import { ValidationError } from '@comlino/base'
import type { RequestLogModel } from '@nexmux/nm-core'
import type { ConsoleServices } from '../../runtime/console-runtime.js'
import { asRecord, str } from '../../shared/query.js'
import { fieldPolicyOf, type FieldPolicyCarrier } from '../../shared/field-policy.js'
import { logProviderName, logModelName } from './ops-export.helpers.js'

const MAX_EXPORT_ROWS = 5000
const MAX_RANGE_DAYS = 31

export interface CallLogExportColumn {
  key: string
  header: string
  field: string
  value: (log: RequestLogModel) => string
}

export interface CallLogExportResult {
  filename: string
  mimeType: string
  content: string
  rowCount: number
  columns: string[]
  redacted: true
}

const COLUMNS: CallLogExportColumn[] = [
  { key: 'time', header: 'requested_at', field: 'callLog.time', value: (log) => log.requestedAt },
  { key: 'request_id', header: 'request_id', field: 'callLog.requestId', value: (log) => log.requestId },
  { key: 'status', header: 'status', field: 'callLog.status', value: (log) => log.status },
  { key: 'http_status', header: 'http_status', field: 'callLog.httpStatus', value: (log) => (log.httpStatus === null ? '' : String(log.httpStatus)) },
  { key: 'route', header: 'route_code', field: 'callLog.routeCode', value: (log) => log.routeCode ?? '' },
  { key: 'provider', header: 'provider', field: 'callLog.provider', value: (log) => logProviderName(log) },
  { key: 'model', header: 'model', field: 'callLog.model', value: (log) => logModelName(log) },
  { key: 'latency_ms', header: 'latency_ms', field: 'callLog.latencyMs', value: (log) => (log.latencyMs === null ? '' : String(log.latencyMs)) },
  { key: 'ttft_ms', header: 'ttft_ms', field: 'callLog.ttftMs', value: (log) => (log.ttftMs === null ? '' : String(log.ttftMs)) },
  { key: 'input_tokens', header: 'input_tokens', field: 'callLog.tokens', value: (log) => String(log.inputTokens) },
  { key: 'output_tokens', header: 'output_tokens', field: 'callLog.tokens', value: (log) => String(log.outputTokens) },
  { key: 'total_tokens', header: 'total_tokens', field: 'callLog.tokens', value: (log) => String(log.totalTokens) },
  { key: 'cost', header: 'cost', field: 'callLog.cost', value: (log) => log.cost ?? '' },
  { key: 'billed', header: 'billed', field: 'callLog.cost', value: (log) => log.billed ?? '' },
  { key: 'currency', header: 'currency', field: 'callLog.cost', value: (log) => log.currency ?? '' },
  { key: 'error_code', header: 'error_code', field: 'callLog.errorCode', value: (log) => log.errorCode ?? '' }
]

function csvCell(value: string, masked: boolean): string {
  if (masked) return '***'
  // Prevent spreadsheet formula injection for user-controlled cells.
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value
  if (/[",\r\n]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`
  return safe
}

function parseBound(value: unknown, endOfDay: boolean): Date | undefined {
  const text = str(value).trim()
  if (text === '') return undefined
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return new Date(`${text}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`)
  }
  const parsed = new Date(text)
  if (Number.isNaN(parsed.getTime())) {
    throw new ValidationError([{ field: endOfDay ? 'end' : 'start', code: 'INVALID', message: 'invalid date bound' }])
  }
  return parsed
}

/** Bounded, redacted CSV export of call logs with field-level and export permissions. */
export class CallLogExportService {
  constructor(private readonly services: ConsoleServices) {}

  async export(
    query: Record<string, unknown>,
    authorization?: FieldPolicyCarrier | null
  ): Promise<CallLogExportResult> {
    const body = asRecord(query)
    const to = parseBound(body.end ?? body.to, true) ?? new Date()
    const from = parseBound(body.start ?? body.from, false) ?? new Date(to.getTime() - 86_400_000)
    if (from.getTime() > to.getTime()) {
      throw new ValidationError([{ field: 'start', code: 'INVALID', message: 'start must be before end' }])
    }
    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * 86_400_000) {
      throw new ValidationError([{ field: 'start', code: 'INVALID', message: `export range cannot exceed ${MAX_RANGE_DAYS} days` }])
    }
    const columns = COLUMNS.filter((column) => fieldPolicyOf(authorization, column.field) !== 'omit')
    const lines = [columns.map((column) => csvCell(column.header, false)).join(',')]
    let rowCount = 0
    const pageSize = 200
    for (let page = 1; rowCount < MAX_EXPORT_ROWS; page += 1) {
      const result = await this.services.requestLog.query({ from, to, page, pageSize, order: 'asc' })
      if (result.items.length === 0) break
      for (const log of result.items) {
        if (rowCount >= MAX_EXPORT_ROWS) break
        lines.push(
          columns
            .map((column) => {
              const masked = fieldPolicyOf(authorization, column.field) === 'mask'
              return csvCell(column.value(log), masked)
            })
            .join(',')
        )
        rowCount += 1
      }
      if (result.items.length < pageSize || page * pageSize >= result.total) break
    }
    const filename = `nexmux-call-logs-${from.toISOString().slice(0, 10)}-to-${to.toISOString().slice(0, 10)}.csv`
    return {
      filename,
      mimeType: 'text/csv; charset=utf-8',
      content: `${lines.join('\n')}\n`,
      rowCount,
      columns: columns.map((column) => column.key),
      redacted: true
    }
  }
}
