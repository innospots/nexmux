import { Decimal } from 'decimal.js'
import type { DatabaseService } from '@comlino/core/database'
import { ClientRepository } from '../../access/repository/client.repository.js'
import { RequestLogRepository } from '../../ops/repository/request-log.repository.js'
import { LimitCounterRepository } from '../repository/limit-counter.repository.js'
import { quotaCounterKey, type QuotaWindow } from '../domain/model/quota-window.js'

export interface QuotaCounterReconcileInput {
  now?: Date
  dryRun?: boolean
}

export interface QuotaCounterReconcileItem {
  key: string
  clientId: string
  ruleId: string
  metric: string
  expected: string
  actual: string | null
  action: 'created' | 'updated' | 'removed' | 'unchanged' | 'would_repair'
}

export interface QuotaCounterReconcileResult {
  checked: number
  repaired: number
  created: number
  updated: number
  removed: number
  unchanged: number
  skipped: number
  items: QuotaCounterReconcileItem[]
  dryRun: boolean
  at: string
}

interface ParsedQuotaRule {
  ruleId: string
  quotaType: 'TOTAL' | 'PERIOD'
  metric: string
  cycle: string | null
}

const METRICS = new Set(['TOTAL_TOKEN', 'REQUEST', 'INPUT_TOKEN', 'OUTPUT_TOKEN'])
const MAX_ITEMS = 200

/** Rebuild/repair quota rows in nm_limit_counter from authoritative nm_request_log data. */
export class QuotaCounterReconcileService {
  private readonly clients: ClientRepository
  private readonly logs: RequestLogRepository
  private readonly counters: LimitCounterRepository

  constructor(db: DatabaseService) {
    this.clients = new ClientRepository(db)
    this.logs = new RequestLogRepository(db)
    this.counters = new LimitCounterRepository(db)
  }

  async run(input: QuotaCounterReconcileInput = {}): Promise<QuotaCounterReconcileResult> {
    const now = input.now ?? new Date()
    const dryRun = input.dryRun === true
    const result: QuotaCounterReconcileResult = {
      checked: 0,
      repaired: 0,
      created: 0,
      updated: 0,
      removed: 0,
      unchanged: 0,
      skipped: 0,
      items: [],
      dryRun,
      at: now.toISOString()
    }
    const clients = await this.clients.findAll()
    for (const client of clients) {
      const rules = parseRules(client.configJson)
      for (const rule of rules) {
        result.checked += 1
        const window = quotaCounterKey({
          ruleId: rule.ruleId,
          clientId: client.clientId,
          metric: rule.metric,
          quotaType: rule.quotaType,
          cycle: rule.cycle,
          at: now
        })
        const expected = await this.expectedUsage(client.clientId, rule, window, now)
        const existing = await this.counters.findByKey(window.key)
        const expired = existing !== null && new Date(existing.expiresAt).getTime() <= now.getTime()
        const actual = existing !== null && !expired ? new Decimal(existing.used) : null
        if (actual !== null && actual.eq(expected)) {
          result.unchanged += 1
          continue
        }
        const action = existing === null ? (expected.isZero() ? 'removed' : 'created') : 'updated'
        if (expected.isZero() && actual === null) {
          if (existing !== null) {
            if (!dryRun) await this.counters.delete(existing.counterId)
            result.removed += 1
            result.repaired += 1
            pushItem(result.items, {
              key: window.key,
              clientId: client.clientId,
              ruleId: rule.ruleId,
              metric: rule.metric,
              expected: '0',
              actual: existing.used,
              action: dryRun ? 'would_repair' : 'removed'
            })
          } else {
            result.unchanged += 1
          }
          continue
        }
        result.repaired += 1
        if (existing === null) result.created += 1
        else result.updated += 1
        pushItem(result.items, {
          key: window.key,
          clientId: client.clientId,
          ruleId: rule.ruleId,
          metric: rule.metric,
          expected: expected.toString(),
          actual: actual?.toString() ?? null,
          action: dryRun ? 'would_repair' : action
        })
        if (dryRun) continue
        const windowStart = rule.quotaType === 'TOTAL' ? existing?.windowStart ?? now : window.windowStart
        const expiresAt = rule.quotaType === 'TOTAL' ? window.windowEnd : window.windowEnd
        if (existing === null) {
          await this.counters.create({
            counterKey: window.key,
            used: expected.toString(),
            windowStart,
            expiresAt
          })
        } else {
          await this.counters.update(existing.counterId, {
            used: expected.toString(),
            windowStart,
            expiresAt
          })
        }
      }
    }
    return result
  }

  private async expectedUsage(
    clientId: string,
    rule: ParsedQuotaRule,
    window: QuotaWindow,
    now: Date
  ): Promise<Decimal> {
    const from = rule.quotaType === 'TOTAL' ? undefined : window.windowStart
    const { items } = await this.logs.list({
      clientId,
      ...(from !== undefined ? { from } : {}),
      to: now,
      order: 'asc'
    })
    let total = new Decimal(0)
    for (const log of items) {
      if (rule.metric === 'REQUEST') total = total.plus(1)
      else if (rule.metric === 'INPUT_TOKEN') total = total.plus(Number(log.inputTokens ?? 0))
      else if (rule.metric === 'OUTPUT_TOKEN') total = total.plus(Number(log.outputTokens ?? 0))
      else total = total.plus(Number(log.inputTokens ?? 0)).plus(Number(log.outputTokens ?? 0))
    }
    return total
  }
}

function parseRules(config: Record<string, unknown> | null | undefined): ParsedQuotaRule[] {
  if (config === null || config === undefined) return []
  const rawRules = (config as Record<string, unknown>).quotaRules
  if (!Array.isArray(rawRules)) return []
  const rules: ParsedQuotaRule[] = []
  for (const raw of rawRules) {
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    if (row.status === 'DISABLED') continue
    const ruleId = typeof row.quotaRuleId === 'string' ? row.quotaRuleId : ''
    const metric = typeof row.metric === 'string' ? row.metric : ''
    const quotaType = row.quotaType === 'PERIOD' ? 'PERIOD' : row.quotaType === 'TOTAL' ? 'TOTAL' : null
    if (ruleId === '' || !METRICS.has(metric) || quotaType === null) continue
    rules.push({
      ruleId,
      quotaType,
      metric,
      cycle: typeof row.cycle === 'string' ? row.cycle : null
    })
  }
  return rules
}

function pushItem(items: QuotaCounterReconcileItem[], item: QuotaCounterReconcileItem): void {
  if (items.length < MAX_ITEMS) items.push(item)
}
