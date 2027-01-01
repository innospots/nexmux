import { NotFoundError } from '@comlino/base'
import { OpsCodes, type RequestLogModel } from '@nexmux/nm-core'
import type { ConsoleRuntime, ConsoleServices } from '../../runtime/console-runtime.js'
import { asRecord, includesText, str } from '../../shared/query.js'
import {
  logClientCode,
  logClientName,
  logModelCode,
  logModelName,
  logProviderCode,
  logProviderName,
  modelOptionsOf,
  promptRecordOf,
  toCallLogRecord,
  toCostRecord
} from '../mapper/ops.mapper.js'
import type {
  CallLogListResult,
  CallLogRecord,
  CostListResult,
  CostRecord,
  RequestLogModelOptionsVo
} from '../domain/vo/ops.vo.js'

function isAll(value: string): boolean {
  return value === '' || value === 'all' || value === 'ALL'
}

function parseDateBound(value: unknown, endOfDay = false): Date | undefined {
  const text = str(value).trim().slice(0, 10)
  if (text === '' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return undefined
  return new Date(`${text}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`)
}

function rangeOf(query: Record<string, unknown>): { from?: Date; to?: Date } {
  const from = parseDateBound(query.start, false)
  const to = parseDateBound(query.end, true)
  return {
    ...(from !== undefined ? { from } : {}),
    ...(to !== undefined ? { to } : {})
  }
}

function promptMessagesOf(raw: unknown): Array<{ role: string; content: string }> {
  const list = Array.isArray(raw) ? raw : Array.isArray(asRecord(raw).messages) ? (asRecord(raw).messages as unknown[]) : []
  return list.map((item) => {
    const row = asRecord(item)
    return {
      role: str(row.role) || 'user',
      content: typeof row.content === 'string' ? row.content : JSON.stringify(row.content ?? '')
    }
  })
}

/** DB-backed query service for call logs, cost details and request-log filters. */
export class OpsQueryService {
  constructor(
    private readonly runtime: ConsoleRuntime,
    private readonly services: ConsoleServices
  ) {}

  async listCallLogs(query: Record<string, unknown>): Promise<CallLogListResult & { page: number; pageSize: number }> {
    const retentionDays = await this.numberSetting('nexmux.service.logRetentionDays', 30)
    const detailRetentionDays = await this.numberSetting('nexmux.service.detailLogRetentionDays', 7)
    const logs = (await this.services.requestLog.listAll(rangeOf(query))).sort(
      (left, right) => Date.parse(right.requestedAt) - Date.parse(left.requestedAt)
    )
    const filtered = logs.filter((log) => matchesCallLogQuery(log, query))
    const page = Math.max(1, Math.floor(Number(query.page ?? query.pageNo) || 1))
    const pageSize = Math.min(200, Math.max(1, Math.floor(Number(query.pageSize) || 20)))
    const start = (page - 1) * pageSize
    return {
      items: filtered.slice(start, start + pageSize).map((log) => toCallLogRecord(log, retentionDays)),
      total: filtered.length,
      page,
      pageSize,
      filteredText: `共 ${filtered.length} 条日志`,
      retentionDays,
      detailRetentionDays
    }
  }

  async getCallLog(id: string): Promise<CallLogRecord> {
    const retentionDays = await this.numberSetting('nexmux.service.logRetentionDays', 30)
    const log = await this.services.requestLog.getByIdOrRequestId(decodeURIComponent(id))
    const record = toCallLogRecord(log, retentionDays)
    const detail = await this.loadDetail(log)
    if (detail !== null) {
      record.pr = promptRecordOf(log.detailRef, detail.raw)
      record.promptMessages = promptMessagesOf(detail.prompt)
      record.responseContent =
        typeof detail.response === 'string' ? detail.response : JSON.stringify(detail.response ?? null, null, 2)
      record.hasPromptMessages = record.promptMessages.length > 0
      record.hasResponseContent = record.responseContent !== ''
      record.detailAvailable = true
    } else {
      record.detailAvailable = false
      record.detailUnavailableReason = log.detailRef === null ? '未留存正文（METADATA_ONLY）' : '明细不可用或已过期'
    }
    record.gatewayUsage = await this.gatewayUsageOf(log)
    return record
  }

  async modelOptions(): Promise<RequestLogModelOptionsVo> {
    return modelOptionsOf(await this.services.requestLog.listAll({}))
  }

  async listCosts(query: Record<string, unknown>): Promise<CostListResult & { page: number; pageSize: number }> {
    const logs = (await this.services.requestLog.listAll(rangeOf(query))).sort(
      (left, right) => Date.parse(right.requestedAt) - Date.parse(left.requestedAt)
    )
    const costs = logs.filter(hasCost).filter((log) => matchesCostQuery(log, query)).map(toCostRecord)
    const page = Math.max(1, Math.floor(Number(query.page ?? query.pageNo) || 1))
    const pageSize = Math.min(200, Math.max(1, Math.floor(Number(query.pageSize) || 20)))
    const start = (page - 1) * pageSize
    return { items: costs.slice(start, start + pageSize), total: costs.length, page, pageSize }
  }

  async getCost(id: string): Promise<CostRecord> {
    const log = await this.services.requestLog.getByIdOrRequestId(decodeURIComponent(id))
    if (!hasCost(log)) throw new NotFoundError(OpsCodes.REQUEST_LOG_NOT_FOUND, { id })
    return toCostRecord(log)
  }

  private async numberSetting(key: string, fallback: number): Promise<number> {
    const value = await this.runtime.settings.get(key)
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback
  }

  private async loadDetail(log: RequestLogModel): Promise<{ prompt: unknown; response: unknown; raw: Record<string, unknown> } | null> {
    const reader = (this.runtime as ConsoleRuntime & {
      detailReader?: (ref: Record<string, unknown>) => Promise<Record<string, unknown> | null>
    }).detailReader
    if (!log.detailRef || typeof reader !== 'function') return null
    try {
      const raw = await reader(log.detailRef)
      if (raw === null) return null
      return { prompt: raw.prompt ?? null, response: raw.response ?? null, raw }
    } catch {
      return null
    }
  }

  private async gatewayUsageOf(log: RequestLogModel): Promise<Record<string, unknown> | null> {
    const code = logClientCode(log)
    if (code === '') return null
    const logs = await this.services.requestLog.listAll({})
    const clientLogs = logs.filter((item) => logClientCode(item) === code)
    if (clientLogs.length === 0) return null
    const tokens = clientLogs.reduce((sum, item) => sum + item.totalTokens, 0)
    const cost = clientLogs.reduce((sum, item) => sum + Number(item.cost ?? 0), 0)
    return { code, name: logClientName(log), requests: clientLogs.length, tokens, cost: cost.toFixed(2) }
  }
}

function matchesCallLogQuery(log: RequestLogModel, query: Record<string, unknown>): boolean {
  const status = str(query.status)
  if (!isAll(status) && log.status.toLowerCase() !== status.toLowerCase()) return false
  const model = str(query.model)
  if (!isAll(model) && logModelCode(log) !== model) return false
  const provider = str(query.provider)
  if (!isAll(provider) && logProviderCode(log) !== provider) return false
  const protocol = str(query.protocol)
  if (!isAll(protocol) && log.protocolIn !== protocol) return false
  const route = str(query.route)
  if (!isAll(route) && log.routeCode !== route) return false
  const gateway = str(query.gateway)
  if (!isAll(gateway) && logClientCode(log) !== gateway) return false
  const routeGroup = str(query.routeGroup)
  if (!isAll(routeGroup) && str(log.subject?.routeGroupName) !== routeGroup) return false
  const email = str(query.email).trim()
  if (email !== '' && !includesText([str(log.subject?.userEmail)], email)) return false
  const appKey = str(query.appKey).trim()
  if (appKey !== '' && !includesText([log.appKeyId ?? '', logClientName(log)], appKey)) return false
  return true
}

function hasCost(log: RequestLogModel): boolean {
  return log.cost !== null || log.billed !== null || log.costDetail !== null
}

function matchesCostQuery(log: RequestLogModel, query: Record<string, unknown>): boolean {
  const application = str(query.application).trim()
  if (application !== '' && !includesText([logClientCode(log)], application)) return false
  const appKey = str(query.appKey).trim()
  if (appKey !== '' && !includesText([log.appKeyId ?? '', logClientName(log)], appKey)) return false
  const alias = str(query.alias).trim()
  if (alias !== '' && !includesText([str(log.subject?.routeAlias), log.routeCode ?? ''], alias)) return false
  const model = str(query.model)
  if (!isAll(model) && !includesText([logModelName(log), logModelCode(log)], model)) return false
  const provider = str(query.provider)
  if (!isAll(provider) && !includesText([logProviderName(log), logProviderCode(log)], provider)) return false
  return true
}
