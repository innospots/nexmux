import type { CallLogListResult, CallLogRecord, CostListResult, CostRecord, RequestLogModelOptionsVo } from '../domain/vo/ops.vo.js'
import type { SelectOption } from '../../shared/domain/vo/common.vo.js'
import type { MockStore } from '../../mock/store.js'
import { includesText, splitList } from '../../shared/query.js'

function isAll(value: string): boolean {
  return value === '' || value === 'all' || value === 'ALL'
}

export function filterCallLogs(store: MockStore, query: Record<string, unknown>): CallLogListResult {
  const status = typeof query.status === 'string' ? query.status : 'all'
  const model = typeof query.model === 'string' ? query.model : 'all'
  const provider = typeof query.provider === 'string' ? query.provider : 'all'
  const protocol = typeof query.protocol === 'string' ? query.protocol : 'all'
  const routeGroup = typeof query.routeGroup === 'string' ? query.routeGroup : 'all'
  const gateway = typeof query.gateway === 'string' ? query.gateway : 'all'
  const route = typeof query.route === 'string' ? query.route : 'all'
  const email = typeof query.email === 'string' ? query.email.trim() : ''
  const appKey = typeof query.appKey === 'string' ? query.appKey.trim() : ''
  const start = typeof query.start === 'string' ? query.start.trim().slice(0, 10) : ''
  const end = typeof query.end === 'string' ? query.end.trim().slice(0, 10) : ''
  const items = store.state.callLogs.filter((log) => {
    const logDate = (log.requestedAt ?? log.timeUtc).slice(0, 10)
    if (start !== '' && logDate < start) return false
    if (end !== '' && logDate > end) return false
    if (!isAll(status) && log.status !== status.toLowerCase()) return false
    if (!isAll(model) && log.modelCode !== model) return false
    if (!isAll(provider) && log.providerCode !== provider) return false
    if (!isAll(protocol) && log.protocol !== protocol) return false
    if (!isAll(routeGroup) && log.routeGroup !== routeGroup) return false
    if (!isAll(gateway) && log.application !== gateway) return false
    if (!isAll(route) && log.routeCode !== route) return false
    if (email !== '' && !includesText([log.userEmail], email)) return false
    if (appKey !== '' && !includesText([log.appKeyId, log.clientName], appKey)) return false
    return true
  })
  return {
    items: items satisfies CallLogRecord[],
    total: items.length,
    filteredText: `共 ${items.length} 条日志`,
    retentionDays: store.state.settings.logRetentionDays
  }
}

export function requestLogModelOptions(store: MockStore): RequestLogModelOptionsVo {
  const models = new Map<string, SelectOption>()
  const providers = new Map<string, SelectOption>()
  const protocols = new Map<string, SelectOption>()
  const routeGroups = new Map<string, SelectOption>()
  const gateways = new Map<string, SelectOption>()
  const routes = new Map<string, SelectOption>()
  for (const log of store.state.callLogs) {
    if (log.modelCode !== '' && !models.has(log.modelCode)) {
      const providerPrefix = log.providerCode !== '' ? log.providerCode : ''
      void providerPrefix
      models.set(log.modelCode, {
        value: log.modelCode,
        label: log.modelName !== '' ? `${log.modelName}（${log.modelCode}）` : log.modelCode
      })
    }
    if (log.providerCode !== '' && !providers.has(log.providerCode)) {
      providers.set(log.providerCode, { value: log.providerCode, label: log.providerName })
    }
    if (log.protocol !== '' && !protocols.has(log.protocol)) {
      protocols.set(log.protocol, { value: log.protocol, label: log.protocol })
    }
    if (log.routeGroup !== '' && !routeGroups.has(log.routeGroup)) {
      routeGroups.set(log.routeGroup, { value: log.routeGroup, label: log.routeGroup })
    }
    if (log.application !== '' && !gateways.has(log.application)) {
      gateways.set(log.application, {
        value: log.application,
        label: log.clientName !== '' ? `${log.clientName}（${log.application}）` : log.application
      })
    }
    if (log.routeCode !== '' && !routes.has(log.routeCode)) {
      routes.set(log.routeCode, {
        value: log.routeCode,
        label: log.routeName !== '' ? `${log.routeName}（${log.routeCode}）` : log.routeCode
      })
    }
  }
  return {
    items: [{ value: 'all', label: '全部模型' }, ...models.values()],
    providers: [{ value: 'all', label: '全部供应商' }, ...providers.values()],
    protocols: [{ value: 'all', label: '全部协议' }, ...protocols.values()],
    routeGroups: [{ value: 'all', label: '全部路由组' }, ...routeGroups.values()],
    gateways: [{ value: 'all', label: '全部网关' }, ...gateways.values()],
    routes: [{ value: 'all', label: '全部路由' }, ...routes.values()]
  }
}

export function filterCosts(store: MockStore, query: Record<string, unknown>): CostListResult {
  const application = typeof query.application === 'string' ? query.application.trim() : ''
  const appKey = typeof query.appKey === 'string' ? query.appKey.trim() : ''
  const alias = typeof query.alias === 'string' ? query.alias.trim() : ''
  const model = typeof query.model === 'string' && !isAll(query.model) ? query.model : ''
  const provider = typeof query.provider === 'string' && !isAll(query.provider) ? query.provider : ''
  const modelFilter = splitList(model)
  const providerFilter = splitList(provider)
  const items = store.state.costs.filter((cost) => {
    if (application !== '' && !includesText([cost.application], application)) return false
    if (appKey !== '' && !includesText([cost.appKeyId, cost.clientName], appKey)) return false
    if (alias !== '' && !includesText([cost.alias], alias)) return false
    if (modelFilter.length > 0 && !modelFilter.some((item) => cost.modelName.toLowerCase().includes(item.toLowerCase()))) return false
    if (providerFilter.length > 0 && !providerFilter.some((item) => cost.providerName.toLowerCase().includes(item.toLowerCase()))) return false
    return true
  })
  return { items: items satisfies CostRecord[], total: items.length }
}
