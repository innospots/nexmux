import type { AuditListResult, AuditOperatorsResult, AuditRecord } from '../audit/domain/vo/audit.vo.js'
import { paginate } from '../shared/query.js'
import { mockNotFound } from './mock-helpers.js'
import { auditOperators as toAuditOperators, filterAuditLogs } from '../audit/mapper/audit.mapper.js'
import type { MockStore } from './store.js'

export function listAuditLogs(store: MockStore, query: Record<string, unknown>): AuditListResult & { page: number; pageSize: number } {
  const result = filterAuditLogs(store, query)
  const page = paginate(result.items, query, 20)
  return { ...result, items: page.items, page: page.page, pageSize: page.pageSize }
}

export function getAuditLog(store: MockStore, id: string): AuditRecord {
  const found = store.state.audits.find((item) => item.id === id)
  if (!found) mockNotFound(`Audit ${id}`)
  return found
}

export function auditOperators(store: MockStore): AuditOperatorsResult {
  return toAuditOperators(store)
}
