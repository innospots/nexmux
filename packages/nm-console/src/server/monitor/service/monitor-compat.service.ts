import { AlertService, CostReconciliationService, type CreateAlertRuleInput, type UpdateAlertRuleInput } from '@nexmux/nm-core'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { asRecord, num, str } from '../../shared/query.js'

function dateBound(value: unknown, endOfDay: boolean): Date | undefined {
  const text = str(value).trim()
  if (text === '') return undefined
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return new Date(`${text}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`)
  }
  const parsed = new Date(text)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed
}

function ruleInput(body: Record<string, unknown>): CreateAlertRuleInput {
  const dimension = body.dimension !== undefined ? asRecord(body.dimension) : body.dimensionJson !== undefined ? asRecord(body.dimensionJson) : null
  const notify = Array.isArray(body.notifyChannels)
    ? (body.notifyChannels as Record<string, unknown>[])
    : body.notifyChannels === null
      ? null
      : undefined
  return {
    name: str(body.name),
    metric: str(body.metric),
    operator: str(body.operator),
    threshold: (body.threshold as number | string | undefined) ?? '',
    windowSeconds: Number(body.windowSeconds) || 0,
    dimension: dimension !== null && Object.keys(dimension).length > 0 ? dimension : null,
    severity: str(body.severity) || 'WARNING',
    enabled: body.enabled !== undefined ? body.enabled === true || body.enabled === 'true' : true,
    ...(notify !== undefined ? { notifyChannels: notify } : {})
  }
}

/** Console adapter for alert rules/events and cost reconciliation (nm-core services). */
export class MonitorCompatService {
  private readonly alerts: AlertService

  constructor(
    private readonly runtime: ConsoleRuntime,
    actorId: string
  ) {
    this.alerts = new AlertService(runtime.db, actorId)
  }

  async listRules(): Promise<{ items: unknown[]; total: number }> {
    const items = await this.alerts.listRules()
    return { items, total: items.length }
  }

  async createRule(rawBody: unknown): Promise<unknown> {
    return this.alerts.createRule(ruleInput(asRecord(rawBody)))
  }

  async updateRule(id: string, rawBody: unknown): Promise<unknown> {
    const body = asRecord(rawBody)
    const patch: UpdateAlertRuleInput = {}
    if (body.name !== undefined) patch.name = str(body.name)
    if (body.metric !== undefined) patch.metric = str(body.metric)
    if (body.operator !== undefined) patch.operator = str(body.operator)
    if (body.threshold !== undefined) patch.threshold = body.threshold as number | string
    if (body.windowSeconds !== undefined) patch.windowSeconds = Number(body.windowSeconds)
    if (body.dimension !== undefined) patch.dimension = asRecord(body.dimension)
    if (body.dimensionJson !== undefined) patch.dimension = asRecord(body.dimensionJson)
    if (body.severity !== undefined) patch.severity = str(body.severity)
    if (body.enabled !== undefined) patch.enabled = body.enabled === true || body.enabled === 'true'
    if (body.notifyChannels !== undefined) {
      patch.notifyChannels = Array.isArray(body.notifyChannels) ? (body.notifyChannels as Record<string, unknown>[]) : null
    }
    return this.alerts.updateRule(id, patch)
  }

  async deleteRule(id: string): Promise<{ ok: true }> {
    await this.alerts.deleteRule(id)
    return { ok: true }
  }

  async listEvents(query: Record<string, unknown>): Promise<unknown> {
    return this.alerts.listEvents({
      ...(str(query.ruleId) !== '' ? { ruleId: str(query.ruleId) } : {}),
      ...(str(query.status) !== '' ? { status: str(query.status) } : {}),
      page: num(query.page ?? query.pageNo) ?? 1,
      pageSize: num(query.pageSize) ?? 20
    })
  }

  async evaluate(): Promise<unknown> {
    return this.alerts.evaluate(new Date())
  }

  async costReconciliation(query: Record<string, unknown>): Promise<unknown> {
    const from = dateBound(query.start ?? query.from, false)
    const to = dateBound(query.end ?? query.to, true)
    return new CostReconciliationService(this.runtime.db).run({
      ...(from !== undefined ? { from } : {}),
      ...(to !== undefined ? { to } : {})
    })
  }
}
