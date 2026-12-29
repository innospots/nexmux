import type { CallLogListResult, CallLogRecord, CostListResult, CostRecord, RequestLogModelOptionsVo } from '../ops/domain/vo/ops.vo.js'
import type { SelectOption } from '../shared/domain/vo/common.vo.js'
import { paginate } from '../shared/query.js'
import { mockNotFound } from './mock-helpers.js'
import { filterCallLogs, filterCosts, requestLogModelOptions } from '../ops/mapper/ops.mapper.js'
import type { MockStore } from './store.js'

export function listCallLogs(store: MockStore, query: Record<string, unknown>): CallLogListResult & { page: number; pageSize: number } {
  const result = filterCallLogs(store, query)
  const page = paginate(result.items, query, 20)
  return { ...result, items: page.items, page: page.page, pageSize: page.pageSize }
}

export function getCallLog(store: MockStore, id: string): CallLogRecord {
  const found = store.state.callLogs.find((item) => item.id === id)
  if (!found) mockNotFound(`CallLog ${id}`)
  return found
}

export function readRequestLogModelOptions(store: MockStore): RequestLogModelOptionsVo {
  return requestLogModelOptions(store)
}

export function listCosts(store: MockStore, query: Record<string, unknown>): CostListResult & { page: number; pageSize: number } {
  const result = filterCosts(store, query)
  const page = paginate(result.items, query, 20)
  return { ...result, items: page.items, page: page.page, pageSize: page.pageSize }
}

export function getCost(store: MockStore, id: string): CostRecord {
  const found = store.state.costs.find((item) => item.id === id || item.requestId === id)
  if (!found) mockNotFound(`Cost ${id}`)
  return found
}

export type { SelectOption }
