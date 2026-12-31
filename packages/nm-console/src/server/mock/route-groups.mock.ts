import type { ClientRecord } from '../access/domain/vo/access.vo.js'
import type {
  RouteDecisionVo,
  RouteGroupEntranceVo,
  RouteGroupHealth,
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
    entranceSummary: entrances.length === 0 ? '未绑定网关' : entrances.map((entrance) => entrance.name).join('、'),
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
    healthSummary: body.status === 'draft' ? '路由组尚未发布，绑定网关后即可对外提供调用' : '新建路由组，等待首次调用',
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
    ? '路由组已发布，尚未绑定网关'
    : '路由组已发布到网关，调用可按当前路由编排生效'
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

function monitorRange(query: Record<string, unknown>): { start: string; end: string; days: number } {
  const start = typeof query.start === 'string' ? query.start.trim().slice(0, 10) : ''
  const end = typeof query.end === 'string' ? query.end.trim().slice(0, 10) : ''
  const startMs = start === '' ? Number.NaN : Date.parse(`${start}T00:00:00Z`)
  const endMs = end === '' ? Number.NaN : Date.parse(`${end}T00:00:00Z`)
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
    return { start, end, days: 1 }
  }
  const days = Math.max(1, Math.min(31, Math.round((endMs - startMs) / 86400000) + 1))
  return { start, end, days }
}

function scaleTokenText(text: string, factor: number): string {
  if (factor === 1 || text === '—' || text === '') return text
  const match = /^([\d.]+)([KMB])?$/.exec(text.trim())
  if (!match) return text
  const multiplier = match[2] === 'B' ? 1_000_000_000 : match[2] === 'M' ? 1_000_000 : match[2] === 'K' ? 1000 : 1
  const value = Number.parseFloat(match[1] ?? '0') * multiplier * factor
  if (!Number.isFinite(value)) return text
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1000) return `${(value / 1000).toFixed(2)}K`
  return `${Math.round(value)}`
}

function scaleCostText(text: string, factor: number): string {
  if (factor === 1 || text === '—' || text === '') return text
  const value = Number.parseFloat(text.replace(/[$,]/g, ''))
  if (!Number.isFinite(value)) return text
  return `$${(value * factor).toFixed(2)}`
}

function scaleGroupMetrics(metrics: RouteGroupMetricsVo, factor: number): RouteGroupMetricsVo {
  if (factor === 1) return metrics
  const requests24h = Math.round(metrics.requests24h * factor)
  const failoverCount = Math.round(metrics.failoverCount * factor)
  return {
    ...metrics,
    requests24h,
    requestsText: thousand(requests24h),
    failoverCount,
    failoverText: requests24h === 0 ? '—' : `${((failoverCount / requests24h) * 100).toFixed(1)}%`,
    tokensText: scaleTokenText(metrics.tokensText, factor),
    costText: scaleCostText(metrics.costText, factor)
  }
}

function scaleRouteMetric(metric: RouteMetricSeed, factor: number): RouteMetricSeed {
  if (factor === 1) return metric
  return {
    ...metric,
    requests24h: Math.round(metric.requests24h * factor),
    tokensText: scaleTokenText(metric.tokensText, factor),
    costText: scaleCostText(metric.costText, factor)
  }
}

export function getRouteMonitor(store: MockStore, query: Record<string, unknown> = {}): RouteMonitorResult {
  const range = monitorRange(query)
  const factor = range.days
  const groups = store.state.routeGroups
    .map((group) => recompute(store, group))
    .map((group) => ({ ...group, metrics: scaleGroupMetrics(group.metrics, factor) }))

  // Monitoring only includes running routes with actual traffic in the selected range.
  const activeRouteEntries = store.state.routes
    .filter((route) => route.status === 'enabled')
    .map((route) => {
      const metric = scaleRouteMetric(routeMetricOf(store, route.code), factor)
      return { route, metric }
    })
    .filter((entry) => entry.metric.requests24h > 0)

  const totalWeightOf = (route: (typeof activeRouteEntries)[number]['route']): number => {
    const sum = route.models.reduce((acc, model) => acc + (model.weight > 0 ? model.weight : 1), 0)
    return sum > 0 ? sum : 1
  }

  const monitorRoutes: RouteMonitorRouteRowVo[] = activeRouteEntries.map(({ route, metric }) => {
    const group = groups.find((item) => item.routeCodes.includes(route.code))
    const health: RouteGroupHealth =
      metric.successRate >= 95 ? 'healthy' : metric.successRate >= 85 ? 'degraded' : 'down'
    const healthLabel = health === 'healthy' ? '健康' : health === 'degraded' ? '降级' : '异常'
    const healthSummary =
      health === 'healthy'
        ? '调用稳定，模型成员响应正常'
        : health === 'degraded'
          ? '成功率波动，存在降级风险'
          : '失败率偏高，需检查上游与备用成员'
    const enabledModels = route.models.filter((item) => item.status === 'enabled').length
    const failedRequests = Math.round(metric.requests24h * (1 - metric.successRate / 100))
    const failoverCount = Math.round(metric.requests24h * (metric.failoverRate / 100))
    const weightSum = totalWeightOf(route)
    const models = route.models.map((model, index) => {
      const weight = model.weight > 0 ? model.weight : 1
      const sharePercent = Math.round((weight / weightSum) * 1000) / 10
      const requests = Math.round(metric.requests24h * (weight / weightSum))
      const single = route.models.length === 1
      const successRate = single
        ? metric.successRate
        : Math.max(80, Math.min(99.9, metric.successRate + (index === 0 ? 0.3 : -0.4)))
      const avgLatencyMs = single
        ? metric.avgLatencyMs
        : Math.round(metric.avgLatencyMs * (0.92 + index * 0.12))
      const p95LatencyMs = single
        ? metric.p95LatencyMs
        : Math.round(metric.p95LatencyMs * (0.94 + index * 0.1))
      const failed = Math.round(requests * (1 - successRate / 100))
      const providerName = model.providerSummary.split(' · ')[0]?.trim() || '—'
      const providerCode = model.modelCode.includes('~') ? model.modelCode.split('~')[0] ?? '' : ''
      return {
        modelCode: model.modelCode,
        modelName: model.modelName,
        providerCode,
        providerName,
        roleLabel: route.models.length === 1 ? '唯一成员' : index === 0 ? '主成员' : '备选成员',
        weight: Math.round(sharePercent),
        priority: model.priority,
        status: model.status,
        statusLabel: model.status === 'enabled' ? '启用' : '停用',
        requestsText: thousand(requests),
        sharePercent,
        successRateText: requests === 0 ? '—' : `${successRate.toFixed(1)}%`,
        avgLatencyText: requests === 0 ? '—' : `${avgLatencyMs}ms`,
        p95LatencyText: requests === 0 ? '—' : `${p95LatencyMs}ms`,
        failedText: thousand(failed)
      }
    })
    const latestDecision = store.state.routeDecisions.find((decision) => decision.routeCode === route.code)
    return {
      code: route.code,
      name: route.name,
      alias: route.alias || route.code,
      typeLabel: route.typeLabel,
      path: route.path,
      routeGroupCode: group?.code ?? '',
      routeGroupName: group?.name ?? '未归属路由组',
      strategyLabel: group?.strategyLabel ?? route.strategyLabel ?? '—',
      status: route.status,
      statusLabel: route.statusLabel,
      health,
      healthLabel,
      healthSummary,
      requestsText: thousand(metric.requests24h),
      successRateText: `${metric.successRate}%`,
      avgLatencyText: `${metric.avgLatencyMs}ms`,
      p95LatencyText: `${metric.p95LatencyMs}ms`,
      failoverRateText: `${metric.failoverRate}%`,
      failoverCount,
      failedRequests,
      failedRequestsText: thousand(failedRequests),
      tokensText: metric.tokensText,
      costText: metric.costText,
      modelsText: `${route.models.length} 个模型 · ${enabledModels} 启用`,
      modelsCount: route.models.length,
      enabledModels,
      lastDecisionAt: latestDecision?.time ?? '—',
      lastOutcome: latestDecision?.outcome ?? '',
      lastModel: latestDecision?.model ?? '',
      lastProvider: latestDecision?.provider ?? '',
      models
    }
  })

  const totalRequests = activeRouteEntries.reduce((sum, entry) => sum + entry.metric.requests24h, 0)
  const weightedSuccess =
    totalRequests === 0
      ? 0
      : activeRouteEntries.reduce((sum, entry) => sum + entry.metric.successRate * entry.metric.requests24h, 0) / totalRequests
  const weightedAvgLatency =
    totalRequests === 0
      ? 0
      : Math.round(
          activeRouteEntries.reduce((sum, entry) => sum + entry.metric.avgLatencyMs * entry.metric.requests24h, 0) / totalRequests
        )
  const weightedP95 =
    totalRequests === 0
      ? 0
      : Math.round(
          activeRouteEntries.reduce((sum, entry) => sum + entry.metric.p95LatencyMs * entry.metric.requests24h, 0) / totalRequests
        )
  const failedRequests = Math.max(0, Math.round(totalRequests * (1 - weightedSuccess / 100)))
  const errorRate = totalRequests === 0 ? 0 : (failedRequests / totalRequests) * 100
  const failoverCount = activeRouteEntries.reduce(
    (sum, entry) => sum + Math.round(entry.metric.requests24h * (entry.metric.failoverRate / 100)),
    0
  )

  const monitorGroups: RouteMonitorGroupRowVo[] = groups.map((group) => {
    const unpublished = !group.published || group.status === 'draft'
    const health: RouteGroupHealth = unpublished ? 'degraded' : group.health
    const healthLabel = unpublished
      ? '待发布'
      : group.health === 'healthy'
        ? '健康'
        : group.health === 'degraded'
          ? '降级'
          : '异常'
    return {
      code: group.code,
      name: group.name,
      customerName: group.customerName,
      strategyLabel: group.strategyLabel,
      health,
      healthLabel,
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
    }
  })

  const requestedRoute = typeof query.route === 'string' ? query.route.trim() : ''
  const focusRoute =
    monitorRoutes.find((item) => item.code === requestedRoute) ??
    monitorRoutes.find((item) => item.status === 'enabled') ??
    monitorRoutes[0] ??
    null
  const focusDecisions = focusRoute
    ? store.state.routeDecisions.filter((decision) => decision.routeCode === focusRoute.code)
    : []

  return {
    range,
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
    focusRoute,
    focusDecisions,
    routeOptions: monitorRoutes.map((item) => ({
      value: item.code,
      label: `${item.name}（${item.code}）`
    })),
    decisions: store.state.routeDecisions
  }
}
