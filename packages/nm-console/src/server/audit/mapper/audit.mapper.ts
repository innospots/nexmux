import type {
  AuditListResult,
  AuditOperatorsResult,
  AuditRecord,
  LoginLogListResult,
  OperationAuditListResult
} from '../domain/vo/audit.vo.js'
import type { MockStore } from '../../mock/store.js'
import { includesText } from '../../shared/query.js'

function valueOrAll(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : ''
  return text === 'all' || text === '' ? '' : text
}

export function filterAuditLogs(store: MockStore, query: Record<string, unknown>): AuditListResult {
  const operator = valueOrAll(query.operator)
  const operation = valueOrAll(query.operation)
  const resourceType = valueOrAll(query.resourceType)
  const resourceId = typeof query.resourceId === 'string' ? query.resourceId.trim() : ''
  const keyword = typeof query.keyword === 'string' ? query.keyword.trim() : ''
  const items = store.state.audits.filter((audit) => {
    if (operator !== '' && audit.operator !== operator) return false
    if (operation !== '' && audit.operation !== operation && audit.operationType !== operation) return false
    if (resourceType !== '' && audit.resourceType !== resourceType && audit.resourceTypeKey !== resourceType) return false
    if (resourceId !== '' && !includesText([audit.resourceId], resourceId)) return false
    if (keyword !== '' && !includesText([audit.operation, audit.resourceId, audit.operator], keyword)) return false
    return true
  })
  return { items: items satisfies AuditRecord[], total: items.length, filteredText: `共 ${items.length} 条审计记录` }
}

export function auditOperators(store: MockStore): AuditOperatorsResult {
  const operators = [...new Set(store.state.audits.map((audit) => audit.operator))].sort()
  return {
    items: operators.map((operator) => ({ value: operator, label: operator })),
    operators
  }
}

function boolFilter(value: unknown): boolean | undefined {
  if (value === true || value === 'true' || value === '1') return true
  if (value === false || value === 'false' || value === '0') return false
  return undefined
}

function textQuery(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** Framework-compatible operation audit list (`GET /api/audit/operations` shape). */
export function filterOperationAudits(store: MockStore, query: Record<string, unknown>): OperationAuditListResult {
  const actorId = textQuery(query.actorId)
  const action = textQuery(query.action)
  const success = boolFilter(query.success)
  const items = store.state.audits
    .filter((audit) => {
      if (actorId !== '' && !includesText([audit.operator], actorId)) return false
      if (action !== '' && !includesText([audit.operation, audit.operationType], action)) return false
      if (success !== undefined && success !== true) return false
      return true
    })
    .map((audit) => ({
      id: audit.id,
      occurredAt: audit.timeUtc,
      actorId: audit.operator,
      action: audit.operation,
      resource: `${audit.resourceType} · ${audit.resourceId}`,
      resultCode: 'OK',
      success: true
    }))
  return { items, total: items.length }
}

/** Framework-compatible login audit list (`GET /api/audit/logins` shape). */
export function filterLoginLogs(store: MockStore, query: Record<string, unknown>): LoginLogListResult {
  const userId = textQuery(query.userId)
  const success = boolFilter(query.success)
  const items = store.state.loginLogs.filter((log) => {
    if (userId !== '' && !includesText([log.userId, log.username], userId)) return false
    if (success !== undefined && log.success !== success) return false
    return true
  })
  return { items, total: items.length }
}
