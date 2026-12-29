import type { AuditListResult, AuditOperatorsResult, AuditRecord } from '../domain/vo/audit.vo.js'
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
