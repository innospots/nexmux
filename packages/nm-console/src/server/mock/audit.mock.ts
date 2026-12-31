import type {
  AuditListResult,
  AuditOperatorsResult,
  AuditRecord,
  LoginLogListResult,
  OperationAuditListResult
} from '../audit/domain/vo/audit.vo.js'
import { paginate } from '../shared/query.js'
import { mockNotFound } from './mock-helpers.js'
import {
  auditOperators as toAuditOperators,
  filterAuditLogs,
  filterLoginLogs,
  filterOperationAudits
} from '../audit/mapper/audit.mapper.js'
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

export function listOperationAudits(store: MockStore, query: Record<string, unknown>): OperationAuditListResult & { page: number; pageSize: number } {
  const result = filterOperationAudits(store, query)
  const page = paginate(result.items, query, 20)
  return { ...page, total: result.total }
}

export function listLoginLogs(store: MockStore, query: Record<string, unknown>): LoginLogListResult & { page: number; pageSize: number } {
  const result = filterLoginLogs(store, query)
  const page = paginate(result.items, query, 20)
  return { ...page, total: result.total }
}
