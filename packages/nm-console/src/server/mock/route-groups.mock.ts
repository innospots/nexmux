import type { ClientRecord } from '../access/domain/vo/access.vo.js'
import type {
  RouteDecisionVo,
  RouteGroupEntranceVo,
  RouteGroupListResult,
  RouteGroupMetricsVo,
  RouteGroupRecord,
  RouteGroupRouteVo,
  RouteMetricSeed,
  RouteMonitorGroupRowVo,
  RouteMonitorResult,
  RouteMonitorRouteRowVo
} from '../route/domain/vo/route-group.vo.js'
import { asRecord, includesText, requireString, splitList, str } from '../shared/query.js'
import { mockConflict, mockNotFound, mockValidation } from './mock-helpers.js'
import type { MockStore } from './store.js'

const STRATEGY_LABELS: Record<string, string> = {
  BALANCED: '均匀分担',
  PRIORITY: '优先级',
  FAILOVER: '故障切换',
  CHEAPEST: '成本优先',
  FASTEST: '最快响应'
}

const STRATEGY_SUMMARIES: Record<string, string> = {
  BALANCED: '均匀分担 · 按权重在可用路由间分流',
  PRIORITY: '优先级 · 主路由优先，失败自动降级',
  FAILOVER: 'Failover · 主路由不可用时自动切换',
  CHEAPEST: '成本优先 · 按计费单价与失败率排序',
  FASTEST: '最快响应 · 按 P95 延迟与可用性排序'
}

const EMPTY_METRICS: RouteGroupMetricsVo = {
  requests24h: 0,
  requestsText: '0',
  successRateText: '—',
  avgLatencyText: '—',
  p95LatencyText: '—',
  tokensText: '—',
  costText: '$0.00',
  failoverCount: 0,
  failoverText: '—'
}

function thousand(value: number): string {
  return Math.round(value).toLocaleString('en-US')
}

function findGroup(store: MockStore, idOrCode: string): RouteGroupRecord {
  const decoded = decodeURIComponent(idOrCode)
  const record = store.state.routeGroups.find((item) => item.id === decoded || item.code === decoded)
  if (!record) mockNotFound(`RouteGroup ${idOrCode}`)
  return record
}

function routeMetricOf(store: MockStore, routeCode: string): RouteMetricSeed {
  return (
    store.state.routeMetrics.find((item) => item.routeCode === routeCode) ?? {
      routeCode,
      requests24h: 0,
      successRate: 0,
      avgLatencyMs: 0,
      p95LatencyMs: 0,
      failoverRate: 0,
      tokensText: '—',
      costText: '$0.00'
    }
  )
}

function toRouteRows(store: MockStore, routeCodes: string[]): RouteGroupRouteVo[] {
  return routeCodes.flatMap((routeCode, index) => {
    const route = store.state.routes.find((item) => item.code === routeCode)
    if (!route) return []
    const metric = routeMetricOf(store, routeCode)
    const status = route.status === 'enabled' ? 'enabled' : route.status === 'draft' ? 'draft' : 'disabled'
    const statusLabel = status === 'enabled' ? '启用' : status === 'draft' ? '草稿' : '停用'
    const health = status === 'disabled' ? 'down' : status === 'draft' ? 'degraded' : 'healthy'
    const healthLabel = health === 'healthy' ? '健康' : health === 'degraded' ? '待发布' : '停用'
    return [
      {
        routeCode: route.code,
        routeName: route.name,
        alias: route.alias,
        typeLabel: route.typeLabel,
        roleLabel: index === 0 ? '主路由' : '备用路由',
        weight: index === 0 ? 80 : 20,
        priority: index === 0 ? 'P0' : 'P1',
        status,
        statusLabel,
        health,
        healthLabel,
        requestsText: metric.requests24h === 0 ? '0' : thousand(metric.requests24h),
        successRateText: metric.requests24h === 0 ? '—' : `${metric.successRate}%`,
        avgLatencyText: metric.requests24h === 0 ? '—' : `${metric.avgLatencyMs}ms`
      }
    ]
  })
}

function entranceFromClient(client: ClientRecord): RouteGroupEntranceVo {
  return {
    code: client.code,
    name: client.name,
    customerName: client.customerName ?? '通用客户',
    gatewayTypeLabel: client.gatewayTypeLabel ?? 'OpenAI Chat',
    entryUrl: client.entryUrl ?? `https://api.nexmux.local/gw/${client.code}/v1`,
    status: client.status,
    statusLabel: client.statusLabel
  }
}

function toEntranceRows(store: MockStore, entranceCodes: string[]): RouteGroupEntranceVo[] {
  return entranceCodes.flatMap((code) => {
    const client = store.state.clients.find((item) => item.code === code || item.id === code)
    return client ? [entranceFromClient(client)] : []
  })
}

function recompute(store: MockStore, record: RouteGroupRecord): RouteGroupRecord {
  const routes = toRouteRows(store, record.routeCodes)
  const entrances = toEntranceRows(store, record.entranceCodes)
  return {
    ...record,
    routes,
    routeCount: routes.length,
    routeSummary: routes.length === 0 ? '未绑定路由' : routes.map((route) => route.routeName).join(' → '),
    gatewayEntrances: entrances,
    entranceCount: entrances.length,
    entranceSummary: entrances.length === 0 ? '未绑定网关入口' : entrances.map((entrance) => entrance.name).join('、'),
    primaryRouteCode: routes[0]?.routeCode ?? '',
    fallbackRouteCode: routes[1]?.routeCode ?? '',
    entranceCode: entrances[0]?.code ?? '',
    decisions: store.state.routeDecisions.filter((decision) => decision.routeGroupCode === record.code)
  }
}

function resolveRouteCodes(store: MockStore, rawBody: Record<string, unknown>): string[] {
  const explicit = Array.isArray(rawBody.routeCodes) ? rawBody.routeCodes.map(String) : splitList(rawBody.routeCodes)
  if (explicit.length > 0) {
    return explicit.filter((code) => store.state.routes.some((route) => route.code === code))
  }
  const codes: string[] = []
  const primary = str(rawBody.primaryRouteCode ?? rawBody.routeCode).trim()
  const fallback = str(rawBody.fallbackRouteCode).trim()
  if (primary !== '') codes.push(primary)
  if (fallback !== '' && fallback !== primary) codes.push(fallback)
  return codes.filter((code) => store.state.routes.some((route) => route.code === code))
}

function resolveEntranceCodes(store: MockStore, rawBody: Record<string, unknown>): string[] {
  const explicit = Array.isArray(rawBody.entranceCodes) ? rawBody.entranceCodes.map(String) : splitList(rawBody.entranceCodes)
  if (explicit.length > 0) {
    return explicit.filter((code) => store.state.clients.some((client) => client.code === code))
  }
  const single = str(rawBody.entranceCode).trim()
  return single === '' ? [] : store.state.clients.some((client) => client.code === single) ? [single] : []
}

function slugCode(store: MockStore, rawBody: Record<string, unknown>): string {
  const provided = str(rawBody.code).trim().toLowerCase()
  if (provided !== '') return provided
  const name = str(rawBody.name).trim()
  const ascii = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return ascii !== '' ? ascii : `route-group-${store.nextId('rg').replace('rg-', '')}`
}

export function listRouteGroups(store: MockStore, query: Record<string, unknown>): RouteGroupListResult {
  const keyword = str(query.keyword).trim()
  const status = str(query.status) || 'all'
  const strategy = str(query.strategy) || 'all'
  const all = store.state.routeGroups.map((group) => recompute(store, group))

  const filtered = all.filter((group) => {
    if (keyword !== '' && !includesText([group.name, group.code, group.customerName, group.description], keyword)) return false
    if (status !== 'all' && group.status !== status) return false
    if (strategy !== 'all' && group.strategy !== strategy) return false
    return true
  })

  const publishedGroups = all.filter((group) => group.published).length
  const enabledGroups = all.filter((group) => group.status === 'enabled').length
  const draftGroups = all.filter((group) => group.status === 'draft').length
  const totalRequests = all.reduce((sum, group) => sum + group.metrics.requests24h, 0)
  const weightedSuccess = totalRequests === 0
    ? 0
    : all.reduce((sum, group) => {
        const numeric = Number.parseFloat(group.metrics.successRateText.replace('%', ''))
        return sum + (Number.isFinite(numeric) ? numeric * group.metrics.requests24h : 0)
      }, 0) / totalRequests
  const failoverCount = all.reduce((sum, group) => sum + group.metrics.failoverCount, 0)
  const entranceCodes = new Set(all.flatMap((group) => group.entranceCodes))

  const strategyCounts = new Map<string, number>()
  for (const group of all) strategyCounts.set(group.strategy, (strategyCounts.get(group.strategy) ?? 0) + 1)

  return {
    items: filtered,
    total: filtered.length,
    summary: {
      totalGroups: all.length,
      publishedGroups,
      gatewayEntranceCount: entranceCodes.size,
      requestsText: thousand(totalRequests),
      successRateText: totalRequests === 0 ? '—' : `${weightedSuccess.toFixed(1)}%`,
      failoverText: totalRequests === 0 ? '—' : `${((failoverCount / totalRequests) * 100).toFixed(1)}%`
    },
    filters: {
      status: [
        { value: 'all', text: `全部 ${all.length}` },
        { value: 'enabled', text: `启用 ${enabledGroups}` },
        { value: 'draft', text: `草稿 ${draftGroups}` }
      ],
      strategies: [
        { value: 'all', text: '全部策略' },
        ...[...strategyCounts.entries()].map(([value, count]) => ({ value, text: `${STRATEGY_LABELS[value] ?? value} ${count}` }))
      ]
    },
    templates: store.state.routeGroupTemplates
  }
}

export function getRouteGroup(store: MockStore, idOrCode: string): RouteGroupRecord {
  return recompute(store, findGroup(store, idOrCode))
}

export function createRouteGroup(store: MockStore, rawBody: unknown): RouteGroupRecord {
  store.assertOpen()
  const body = asRecord(rawBody)
  const name = requireString(body, 'name').trim()
  const code = slugCode(store, body)
  if (store.state.routeGroups.some((item) => item.code === code)) mockConflict('code')
  const routeCodes = resolveRouteCodes(store, body)
  if (routeCodes.length === 0) mockValidation('primaryRouteCode', '至少选择一条路由')
  const entranceCodes = resolveEntranceCodes(store, body)
  const strategy = STRATEGY_LABELS[str(body.strategy)] ? str(body.strategy) : 'PRIORITY'
  const now = store.now()
  const id = `rg-${store.nextId('r').replace('r-', '')}`
  const record: RouteGroupRecord = {
    id,
    code,
    name,
    customerName: str(body.customerName).trim() || '通用客户',
    description: str(body.description).trim(),
    strategy,
    strategyLabel: STRATEGY_LABELS[strategy] ?? strategy,
    strategySummary: STRATEGY_SUMMARIES[strategy] ?? strategy,
    status: body.status === 'draft' ? 'draft' : 'enabled',
    statusLabel: body.status === 'draft' ? '草稿' : '启用',
    published: false,
    publishedAt: '',
    publishedBy: '',
    routes: [],
    routeCodes,
    routeCount: routeCodes.length,
    routeSummary: '',
    gatewayEntrances: [],
    entranceCodes,
    entranceCount: entranceCodes.length,
    entranceSummary: '',
    primaryRouteCode: routeCodes[0] ?? '',
    fallbackRouteCode: routeCodes[1] ?? '',
    entranceCode: entranceCodes[0] ?? '',
    metrics: EMPTY_METRICS,
    health: 'healthy',
    healthLabel: body.status === 'draft' ? '待发布' : '健康',
    healthSummary: body.status === 'draft' ? '路由组尚未发布，绑定网关入口后即可对外提供调用' : '新建路由组，等待首次调用',
    lastDecisionAt: '—',
    decisions: [],
    tags: strategy.toLowerCase() === 'cheapest' ? ['cost'] : ['routing'],
    tagsText: '',
    createdAt: now,
    updatedAt: now,
    operator: 'admin'
  }
  record.tagsText = record.tags.join(' · ')
  store.state.routeGroups.push(record)
  return recompute(store, record)
}

export function saveRouteGroup(store: MockStore, idOrCode: string, rawBody: unknown): RouteGroupRecord {
  store.assertOpen()
  const record = findGroup(store, idOrCode)
  const body = asRecord(rawBody)
  if (body.name !== undefined && str(body.name).trim() !== '') record.name = str(body.name).trim()
  if (body.customerName !== undefined) record.customerName = str(body.customerName).trim() || record.customerName
  if (body.description !== undefined) record.description = str(body.description).trim()
  if (body.strategy !== undefined && STRATEGY_LABELS[str(body.strategy)]) {
    record.strategy = str(body.strategy)
    record.strategyLabel = STRATEGY_LABELS[record.strategy] ?? record.strategy
    record.strategySummary = STRATEGY_SUMMARIES[record.strategy] ?? record.strategy
  }
  if (body.routeCodes !== undefined || body.primaryRouteCode !== undefined || body.routeCode !== undefined || body.fallbackRouteCode !== undefined) {
    const nextRoutes = resolveRouteCodes(store, body)
    if (nextRoutes.length > 0) record.routeCodes = nextRoutes
  }
  if (body.entranceCodes !== undefined || body.entranceCode !== undefined) {
    record.entranceCodes = resolveEntranceCodes(store, body)
  }
  if (body.status === 'draft' || body.status === 'enabled') {
    record.status = body.status
    record.statusLabel = body.status === 'draft' ? '草稿' : '启用'
  }
  record.updatedAt = store.now()
  return recompute(store, record)
}

export function publishRouteGroup(store: MockStore, idOrCode: string): RouteGroupRecord {
  store.assertOpen()
  const record = findGroup(store, idOrCode)
  const routes = toRouteRows(store, record.routeCodes)
  if (routes.length === 0) mockValidation('routeCodes', '发布路由组前至少需要绑定一条路由')
  const now = store.now()
  record.status = 'enabled'
  record.statusLabel = '启用'
  record.published = true
  record.publishedAt = now
  record.publishedBy = 'admin'
  record.health = record.entranceCodes.length === 0 ? 'healthy' : record.health
  record.healthLabel = record.entranceCodes.length === 0 ? '待绑定入口' : '健康'
  record.healthSummary = record.entranceCodes.length === 0
    ? '路由组已发布，尚未绑定网关入口'
    : '路由组已发布到网关入口，调用可按当前路由编排生效'
  record.updatedAt = now

  // Publish the route set to bound gateway entrances (mock authorization sync).
  for (const entranceCode of record.entranceCodes) {
    const client = store.state.clients.find((item) => item.code === entranceCode)
    if (!client) continue
    for (const routeCode of record.routeCodes) {
      const route = store.state.routes.find((item) => item.code === routeCode)
      if (!route) continue
      if (client.authRoutes.some((authRoute) => authRoute.code === route.code)) continue
      client.authRoutes.push({
        routeId: route.id,
        code: route.code,
        name: route.name,
        alias: route.alias,
        typeLabel: route.typeLabel,
        path: route.path
      })
    }
    client.routeCount = client.authRoutes.length
    client.updatedAt = now
  }
  return recompute(store, record)
}

export function routeGroupOptions(store: MockStore): Array<{ value: string; label: string }> {
  return store.state.routeGroups.map((group) => ({ value: group.code, label: `${group.name}（${group.customerName}）` }))
}

export function getRouteMonitor(store: MockStore): RouteMonitorResult {
  const groups = store.state.routeGroups.map((group) => recompute(store, group))
  const totalRequests = groups.reduce((sum, group) => sum + group.metrics.requests24h, 0)
  const failoverCount = groups.reduce((sum, group) => sum + group.metrics.failoverCount, 0)
  const weightedSuccess = totalRequests === 0
    ? 0
    : groups.reduce((sum, group) => {
        const numeric = Number.parseFloat(group.metrics.successRateText.replace('%', ''))
        return sum + (Number.isFinite(numeric) ? numeric * group.metrics.requests24h : 0)
      }, 0) / totalRequests
  const weightedAvgLatency = totalRequests === 0
    ? 0
    : Math.round(
        groups.reduce((sum, group) => {
          const numeric = Number.parseFloat(group.metrics.avgLatencyText.replace('ms', ''))
          return sum + (Number.isFinite(numeric) ? numeric * group.metrics.requests24h : 0)
        }, 0) / totalRequests
      )
  const weightedP95 = totalRequests === 0
    ? 0
    : Math.round(
        groups.reduce((sum, group) => {
          const numeric = Number.parseFloat(group.metrics.p95LatencyText.replace('ms', ''))
          return sum + (Number.isFinite(numeric) ? numeric * group.metrics.requests24h : 0)
        }, 0) / totalRequests
      )
  const failedRequests = Math.max(0, Math.round(totalRequests * (1 - weightedSuccess / 100)))
  const errorRate = totalRequests === 0 ? 0 : (failedRequests / totalRequests) * 100

  const monitorGroups: RouteMonitorGroupRowVo[] = groups.map((group) => ({
    code: group.code,
    name: group.name,
    customerName: group.customerName,
    strategyLabel: group.strategyLabel,
    health: group.health,
    healthLabel: group.healthLabel,
    status: group.status,
    statusLabel: group.statusLabel,
    published: group.published,
    publishedLabel: group.published ? '已发布' : '未发布',
    routeSummary: group.routeSummary,
    entranceSummary: group.entranceSummary,
    requestsText: group.metrics.requestsText,
    successRateText: group.metrics.successRateText,
    avgLatencyText: group.metrics.avgLatencyText,
    p95LatencyText: group.metrics.p95LatencyText,
    failoverText: group.metrics.failoverText,
    costText: group.metrics.costText,
    lastDecisionAt: group.lastDecisionAt
  }))

  const uniqueRouteCodes = [...new Set(groups.flatMap((group) => group.routeCodes))]
  const monitorRoutes: RouteMonitorRouteRowVo[] = uniqueRouteCodes.flatMap((routeCode) => {
    const route = store.state.routes.find((item) => item.code === routeCode)
    if (!route) return []
    const metric = routeMetricOf(store, routeCode)
    const group = groups.find((item) => item.routeCodes.includes(routeCode))
    const health = route.status === 'enabled' ? 'healthy' : route.status === 'draft' ? 'degraded' : 'down'
    return [
      {
        code: route.code,
        name: route.name,
        routeGroupName: group?.name ?? '未归属',
        strategyLabel: group?.strategyLabel ?? '—',
        status: route.status,
        statusLabel: route.statusLabel,
        health,
        healthLabel: health === 'healthy' ? '健康' : health === 'degraded' ? '待发布' : '停用',
        requestsText: metric.requests24h === 0 ? '0' : thousand(metric.requests24h),
        successRateText: metric.requests24h === 0 ? '—' : `${metric.successRate}%`,
        avgLatencyText: metric.requests24h === 0 ? '—' : `${metric.avgLatencyMs}ms`,
        p95LatencyText: metric.requests24h === 0 ? '—' : `${metric.p95LatencyMs}ms`,
        failoverRateText: metric.requests24h === 0 ? '—' : `${metric.failoverRate}%`,
        tokensText: metric.tokensText,
        costText: metric.costText
      }
    ]
  })

  return {
    summary: {
      requestsText: thousand(totalRequests),
      activeGroups: groups.filter((group) => group.status === 'enabled').length,
      publishedGroups: groups.filter((group) => group.published).length,
      gatewayEntranceCount: new Set(groups.flatMap((group) => group.entranceCodes)).size,
      successRateText: totalRequests === 0 ? '—' : `${weightedSuccess.toFixed(1)}%`,
      errorRateText: totalRequests === 0 ? '—' : `${errorRate.toFixed(2)}%`,
      failedRequests,
      avgLatencyText: totalRequests === 0 ? '—' : `${weightedAvgLatency}ms`,
      p95LatencyText: totalRequests === 0 ? '—' : `${weightedP95}ms`,
      failoverCount,
      failoverText: totalRequests === 0 ? '—' : `${((failoverCount / totalRequests) * 100).toFixed(1)}%`
    },
    groups: monitorGroups,
    routes: monitorRoutes,
    decisions: store.state.routeDecisions
  }
}

