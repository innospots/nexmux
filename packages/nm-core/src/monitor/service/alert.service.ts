import { Decimal } from 'decimal.js'
import { NotFoundError, ValidationError } from '@comlino/base'
import type { DatabaseService } from '@comlino/core/database'
import { RequestLogService } from '../../ops/service/request-log.service.js'
import type { RequestLogModel } from '../../ops/domain/model/request-log.model.js'
import {
  toAlertEventModel,
  toAlertRuleModel,
  type AlertEventModel,
  type AlertRuleModel
} from '../domain/model/alert.model.js'
import { AlertRuleRepository } from '../repository/alert-rule.repository.js'
import { AlertEventRepository } from '../repository/alert-event.repository.js'
import { assertSafeOutboundUrl, privateOutboundAllowed } from '../../shared/security/ssrf-guard.js'

export interface CreateAlertRuleInput {
  name: string
  metric: string
  operator: string
  threshold: number | string
  windowSeconds: number
  dimension?: Record<string, unknown> | null
  severity?: string
  enabled?: boolean
  notifyChannels?: Record<string, unknown>[] | null
}

export interface UpdateAlertRuleInput {
  name?: string
  metric?: string
  operator?: string
  threshold?: number | string
  windowSeconds?: number
  dimension?: Record<string, unknown> | null
  severity?: string
  enabled?: boolean
  notifyChannels?: Record<string, unknown>[] | null
}

export interface AlertEvaluationResult {
  evaluated: number
  firing: AlertEventModel[]
  resolved: AlertEventModel[]
}

export interface AlertLogger {
  info?(message: string): void
  warn?(message: string): void
  error?(message: string): void
}

export interface AlertServiceOptions {
  fetcher?: typeof fetch
  logger?: AlertLogger
  /** Attempts per channel per evaluation (default 3). */
  maxAttempts?: number
  /** Base backoff between attempts in milliseconds (default 100, 0 in tests). */
  retryBackoffMs?: number
  /** Default webhook timeout in milliseconds (default 5000). */
  webhookTimeoutMs?: number
  sleep?: (ms: number) => Promise<void>
}

export interface AlertChannelDeliveryState {
  type: string
  target: string
  status: 'SENT' | 'FAILED'
  attempts: number
  lastError?: string
  deliveredAt?: string
}

export interface AlertNotificationState {
  phase: 'FIRING' | 'RESOLVED'
  status: 'SENT' | 'PARTIAL' | 'FAILED'
  attempts: number
  lastAttemptAt: string
  deliveredAt?: string
  lastError?: string
  channels: AlertChannelDeliveryState[]
}

interface AlertNotifyState {
  firing?: AlertNotificationState
  resolved?: AlertNotificationState
}

interface NormalizedChannel {
  type: string
  target: string
  url?: string
  headers: Record<string, string>
  timeoutMs: number
}

function redactWebhookTarget(url: string): string {
  if (url === '') return 'webhook'
  try {
    const parsed = new URL(url)
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return 'webhook'
  }
}

function normalizeHeaders(value: unknown): Record<string, string> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
  const headers: Record<string, string> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === 'string' && item !== '') headers[key] = item
  }
  return headers
}

const OPERATORS = new Set(['gt', 'gte', 'lt', 'lte', 'eq', 'ne', '>', '>=', '<', '<=', '==', '!='])

function percentile(values: number[], ratio: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1))] ?? 0
}

function compare(operator: string, value: Decimal, threshold: Decimal): boolean {
  switch (operator) {
    case 'gt':
    case '>':
      return value.gt(threshold)
    case 'gte':
    case '>=':
      return value.gte(threshold)
    case 'lt':
    case '<':
      return value.lt(threshold)
    case 'lte':
    case '<=':
      return value.lte(threshold)
    case 'eq':
    case '==':
      return value.eq(threshold)
    case 'ne':
    case '!=':
      return !value.eq(threshold)
    default:
      return false
  }
}

function metricValue(rule: AlertRuleModel, logs: RequestLogModel[]): Decimal {
  const total = logs.length
  const success = logs.filter((log) => log.status === 'SUCCESS').length
  const latencies = logs.map((log) => log.latencyMs ?? 0)
  switch (rule.metric) {
    case 'ERROR_RATE':
      return total === 0 ? new Decimal(0) : new Decimal(total - success).div(total).mul(100)
    case 'FAILOVER_RATE':
      return total === 0 ? new Decimal(0) : new Decimal(logs.filter((log) => log.failover).length).div(total).mul(100)
    case 'AVG_LATENCY_MS':
      return total === 0 ? new Decimal(0) : new Decimal(latencies.reduce((sum, value) => sum + value, 0)).div(total)
    case 'P95_LATENCY_MS':
      return new Decimal(Math.round(percentile(latencies, 0.95)))
    case 'REQUESTS':
      return new Decimal(total)
    case 'TOTAL_TOKENS':
      return new Decimal(logs.reduce((sum, log) => sum + log.totalTokens, 0))
    case 'COST': {
      let cost = new Decimal(0)
      for (const log of logs) if (log.cost) cost = cost.plus(log.cost)
      return cost
    }
    default:
      return new Decimal(0)
  }
}

function dimensionMatches(log: RequestLogModel, dimension: Record<string, unknown> | null): boolean {
  if (dimension === null) return true
  const entries = Object.entries(dimension)
  if (entries.length === 0) return true
  return entries.every(([key, value]) => {
    if (value === null || value === undefined || value === '') return true
    const actual = (log as unknown as Record<string, unknown>)[key]
    return actual === value || String(actual ?? '') === String(value)
  })
}

/** Alert rules + periodic evaluation over request logs. */
export class AlertService {
  private readonly rules: AlertRuleRepository
  private readonly events: AlertEventRepository
  private readonly logs: RequestLogService
  private readonly fetcher: typeof fetch
  private readonly logger: AlertLogger
  private readonly maxAttempts: number
  private readonly retryBackoffMs: number
  private readonly webhookTimeoutMs: number
  private readonly sleep: (ms: number) => Promise<void>

  constructor(db: DatabaseService, actorId = 'system', options: AlertServiceOptions = {}) {
    this.rules = new AlertRuleRepository(db, actorId)
    this.events = new AlertEventRepository(db)
    this.logs = new RequestLogService(db)
    this.fetcher = options.fetcher ?? fetch
    this.logger = options.logger ?? { info: (message) => console.info(message) }
    this.maxAttempts = Math.max(1, options.maxAttempts ?? 3)
    this.retryBackoffMs = Math.max(0, options.retryBackoffMs ?? 100)
    this.webhookTimeoutMs = Math.max(1, options.webhookTimeoutMs ?? 5_000)
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  private channelsOf(rule: AlertRuleModel): NormalizedChannel[] {
    const raw = Array.isArray(rule.notifyChannels) ? rule.notifyChannels : []
    const channels: NormalizedChannel[] = []
    for (const item of raw) {
      if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
      const config = item as Record<string, unknown>
      const type = String(config.type ?? config.channel ?? config.kind ?? '').trim().toLowerCase()
      const timeoutMs =
        typeof config.timeoutMs === 'number' && Number.isFinite(config.timeoutMs) && config.timeoutMs > 0
          ? config.timeoutMs
          : this.webhookTimeoutMs
      if (type === 'log' || type === 'logger') {
        channels.push({ type: 'log', target: 'log', headers: {}, timeoutMs })
      } else if (type === 'webhook' || type === 'http') {
        const url = typeof config.url === 'string' ? config.url.trim() : typeof config.target === 'string' ? config.target.trim() : ''
        channels.push({
          type: 'webhook',
          target: redactWebhookTarget(url),
          ...(url !== '' ? { url } : {}),
          headers: normalizeHeaders(config.headers),
          timeoutMs
        })
      } else {
        channels.push({ type: type === '' ? 'unknown' : type, target: type === '' ? 'unknown' : type, headers: {}, timeoutMs })
      }
    }
    return channels
  }

  private redactErrorMessage(error: unknown, channel: NormalizedChannel): string {
    const message = error instanceof Error ? error.message : String(error)
    const redacted = channel.url !== undefined && channel.url !== '' ? message.split(channel.url).join(channel.target) : message
    return redacted.slice(0, 300)
  }

  private async deliverChannel(
    channel: NormalizedChannel,
    payload: Record<string, unknown>,
    now: Date
  ): Promise<AlertChannelDeliveryState> {
    let attempts = 0
    let lastError = ''
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      attempts = attempt
      try {
        if (channel.type === 'log') {
          const alert = payload.alert as { summary?: string | null }
          this.logger.info?.(`[nexmux-alert] ${String(payload.event)} ${alert.summary ?? ''}`)
        } else if (channel.type === 'webhook') {
          if (channel.url === undefined || !/^https?:\/\//i.test(channel.url)) {
            throw new Error('webhook url must be http(s)')
          }
          assertSafeOutboundUrl(channel.url, { allowPrivate: privateOutboundAllowed() })
          const controller = new AbortController()
          const timer = setTimeout(() => controller.abort(), channel.timeoutMs)
          timer.unref?.()
          try {
            const response = await this.fetcher(channel.url, {
              method: 'POST',
              headers: { 'content-type': 'application/json', ...channel.headers },
              body: JSON.stringify(payload),
              signal: controller.signal
            })
            if (!response.ok) throw new Error(`webhook returned HTTP ${response.status}`)
          } finally {
            clearTimeout(timer)
          }
        } else {
          throw new Error(`unsupported notification channel type ${channel.type}`)
        }
        return {
          type: channel.type,
          target: channel.target,
          status: 'SENT',
          attempts,
          deliveredAt: now.toISOString()
        }
      } catch (error) {
        lastError = this.redactErrorMessage(error, channel)
        if (attempt < this.maxAttempts && this.retryBackoffMs > 0) {
          await this.sleep(this.retryBackoffMs * attempt)
        }
      }
    }
    return { type: channel.type, target: channel.target, status: 'FAILED', attempts, lastError }
  }

  private async notifyEvent(
    rule: AlertRuleModel,
    event: AlertEventModel,
    phase: 'FIRING' | 'RESOLVED',
    now: Date
  ): Promise<AlertEventModel> {
    const channels = this.channelsOf(rule)
    if (channels.length === 0) return event
    const notifyState: AlertNotifyState = { ...((event.notifyState ?? {}) as AlertNotifyState) }
    const key = phase === 'FIRING' ? 'firing' : 'resolved'
    const previous = notifyState[key]
    if (previous?.status === 'SENT') return event
    const payload = {
      event: phase === 'FIRING' ? 'alert.firing' : 'alert.resolved',
      phase,
      generatedAt: now.toISOString(),
      rule: {
        alertRuleId: rule.alertRuleId,
        name: rule.name,
        metric: rule.metric,
        operator: rule.operator,
        threshold: rule.threshold,
        windowSeconds: rule.windowSeconds,
        severity: rule.severity,
        dimension: rule.dimension
      },
      alert: {
        alertEventId: event.alertEventId,
        fingerprint: event.fingerprint,
        status: event.status,
        value: event.value,
        threshold: event.threshold,
        summary: event.summary,
        startedAt: event.startedAt,
        resolvedAt: event.resolvedAt,
        lastEvaluatedAt: event.lastEvaluatedAt
      }
    }
    const deliveries: AlertChannelDeliveryState[] = []
    let newAttempts = 0
    for (const [index, channel] of channels.entries()) {
      const prior = previous?.channels[index]
      if (
        prior !== undefined &&
        prior.type === channel.type &&
        prior.target === channel.target &&
        prior.status === 'SENT'
      ) {
        deliveries.push(prior)
        continue
      }
      const delivery = await this.deliverChannel(channel, payload, now)
      newAttempts += delivery.attempts
      deliveries.push(delivery)
    }
    const allSent = deliveries.every((delivery) => delivery.status === 'SENT')
    const anySent = deliveries.some((delivery) => delivery.status === 'SENT')
    const firstFailure = deliveries.find((delivery) => delivery.status === 'FAILED')
    const entry: AlertNotificationState = {
      phase,
      status: allSent ? 'SENT' : anySent ? 'PARTIAL' : 'FAILED',
      attempts: (previous?.attempts ?? 0) + newAttempts,
      lastAttemptAt: now.toISOString(),
      ...(allSent ? { deliveredAt: now.toISOString() } : {}),
      ...(firstFailure?.lastError !== undefined ? { lastError: firstFailure.lastError } : {}),
      channels: deliveries
    }
    notifyState[key] = entry
    const updated = await this.events.update(event.alertEventId, {
      notifyStateJson: notifyState as unknown as Record<string, unknown>
    })
    return toAlertEventModel(updated)
  }

  async listRules(): Promise<AlertRuleModel[]> {
    return (await this.rules.findAll()).map(toAlertRuleModel)
  }

  async getRule(id: string): Promise<AlertRuleModel> {
    return toAlertRuleModel(await this.rules.findById(id).catch(() => {
      throw new NotFoundError(undefined, { alertRuleId: id })
    }))
  }

  async createRule(input: CreateAlertRuleInput): Promise<AlertRuleModel> {
    this.validateRule(input)
    const created = await this.rules.create({
      name: input.name.trim(),
      metric: input.metric,
      operator: input.operator,
      threshold: new Decimal(input.threshold).toString(),
      windowSeconds: input.windowSeconds,
      dimensionJson: input.dimension ?? null,
      severity: input.severity ?? 'WARNING',
      enabled: input.enabled ?? true,
      notifyChannelsJson: input.notifyChannels ?? null
    })
    return toAlertRuleModel(created)
  }

  async updateRule(id: string, input: UpdateAlertRuleInput): Promise<AlertRuleModel> {
    const existing = await this.rules.findById(id).catch(() => {
      throw new NotFoundError(undefined, { alertRuleId: id })
    })
    const patch: Record<string, unknown> = {}
    if (input.name !== undefined) patch.name = input.name.trim()
    if (input.metric !== undefined) patch.metric = input.metric
    if (input.operator !== undefined) patch.operator = input.operator
    if (input.threshold !== undefined) patch.threshold = new Decimal(input.threshold).toString()
    if (input.windowSeconds !== undefined) patch.windowSeconds = input.windowSeconds
    if (input.dimension !== undefined) patch.dimensionJson = input.dimension
    if (input.severity !== undefined) patch.severity = input.severity
    if (input.enabled !== undefined) patch.enabled = input.enabled
    if (input.notifyChannels !== undefined) patch.notifyChannelsJson = input.notifyChannels
    const updated = await this.rules.update(existing.alertRuleId, patch)
    return toAlertRuleModel(updated)
  }

  async deleteRule(id: string): Promise<boolean> {
    return this.rules.delete(id)
  }

  async listEvents(query: { ruleId?: string; status?: string; page?: number; pageSize?: number } = {}): Promise<{
    items: AlertEventModel[]
    total: number
    page: number
    pageSize: number
  }> {
    const page = Math.max(1, Math.floor(query.page ?? 1))
    const pageSize = Math.min(200, Math.max(1, Math.floor(query.pageSize ?? 20)))
    const where: Record<string, unknown> = {}
    if (query.ruleId) where.alertRuleId = query.ruleId
    if (query.status) where.status = query.status
    const all = (await this.events.find(where)).map(toAlertEventModel)
    return {
      items: all.slice((page - 1) * pageSize, page * pageSize),
      total: all.length,
      page,
      pageSize
    }
  }

  /** Evaluate all enabled rules at `now`; creates/updates/resolves alert events. */
  async evaluate(now: Date = new Date()): Promise<AlertEvaluationResult> {
    const rules = (await this.rules.findEnabled()).map(toAlertRuleModel)
    const firing: AlertEventModel[] = []
    const resolved: AlertEventModel[] = []
    for (const rule of rules) {
      const from = new Date(now.getTime() - Math.max(1, rule.windowSeconds) * 1000)
      const windowLogs = (await this.logs.listAll({ from, to: now })).filter((log) =>
        dimensionMatches(log, rule.dimension)
      )
      const value = metricValue(rule, windowLogs)
      const threshold = new Decimal(rule.threshold)
      const dimensionKey =
        rule.dimension === null || Object.keys(rule.dimension).length === 0
          ? 'all'
          : Object.entries(rule.dimension)
              .sort(([left], [right]) => left.localeCompare(right))
              .map(([key, item]) => `${key}=${String(item)}`)
              .join(',')
      const fingerprint = `${rule.alertRuleId}:${dimensionKey}`
      const existing = await this.events.findOpenByRule(rule.alertRuleId, fingerprint)
      const triggered = compare(rule.operator, value, threshold)
      const summary = `${rule.name}: ${rule.metric}=${value.toDecimalPlaces(4).toString()} (${rule.operator} ${rule.threshold})`
      if (triggered) {
        let event: AlertEventModel
        if (existing !== null) {
          event = toAlertEventModel(
            await this.events.update(existing.alertEventId, {
              status: 'FIRING',
              value: value.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toString(),
              threshold: rule.threshold,
              lastEvaluatedAt: now,
              summary
            })
          )
        } else {
          event = toAlertEventModel(
            await this.events.create({
              alertRuleId: rule.alertRuleId,
              fingerprint,
              status: 'FIRING',
              value: value.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toString(),
              threshold: rule.threshold,
              dimensionJson: rule.dimension ?? null,
              startedAt: now,
              lastEvaluatedAt: now,
              summary
            })
          )
        }
        firing.push(await this.notifyEvent(rule, event, 'FIRING', now))
      } else if (existing !== null) {
        const resolvedEvent = toAlertEventModel(
          await this.events.update(existing.alertEventId, {
            status: 'RESOLVED',
            value: value.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toString(),
            threshold: rule.threshold,
            resolvedAt: now,
            lastEvaluatedAt: now,
            summary
          })
        )
        resolved.push(await this.notifyEvent(rule, resolvedEvent, 'RESOLVED', now))
      }
    }
    return { evaluated: rules.length, firing, resolved }
  }

  private validateRule(input: CreateAlertRuleInput): void {
    const errors: Array<{ field: string; code: string; message: string }> = []
    if (!input.name || input.name.trim() === '') errors.push({ field: 'name', code: 'REQUIRED', message: 'name is required' })
    if (!input.metric) errors.push({ field: 'metric', code: 'REQUIRED', message: 'metric is required' })
    if (!OPERATORS.has(input.operator)) errors.push({ field: 'operator', code: 'INVALID', message: 'operator is invalid' })
    if (!Number.isFinite(Number(input.threshold))) errors.push({ field: 'threshold', code: 'INVALID', message: 'threshold must be numeric' })
    if (!Number.isFinite(input.windowSeconds) || input.windowSeconds <= 0) {
      errors.push({ field: 'windowSeconds', code: 'INVALID', message: 'windowSeconds must be positive' })
    }
    if (errors.length > 0) throw new ValidationError(errors)
  }
}
