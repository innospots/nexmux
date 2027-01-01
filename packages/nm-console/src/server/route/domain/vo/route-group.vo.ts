import type { ChipFilterItem } from '../../../shared/domain/vo/common.vo.js'

export type RouteGroupHealth = 'healthy' | 'degraded' | 'down'

export interface RouteGroupRouteVo {
  routeCode: string
  routeName: string
  alias: string
  typeLabel: string
  roleLabel: string
  weight: number
  priority: string
  status: string
  statusLabel: string
  health: RouteGroupHealth
  healthLabel: string
  requestsText: string
  successRateText: string
  avgLatencyText: string
}

export interface RouteGroupEntranceVo {
  code: string
  name: string
  customerName: string
  gatewayTypeLabel: string
  entryUrl: string
  status: string
  statusLabel: string
}

export interface RouteGroupMetricsVo {
  requests24h: number
  requestsText: string
  successRateText: string
  avgLatencyText: string
  p95LatencyText: string
  tokensText: string
  costText: string
  failoverCount: number
  failoverText: string
}

export interface RouteDecisionVo {
  id: string
  time: string
  gatewayEntrance: string
  customerName: string
  routeGroupCode: string
  routeGroupName: string
  routeCode: string
  routeName: string
  model: string
  provider: string
  outcome: 'success' | 'fallback' | 'failed'
  outcomeLabel: string
  httpStatus: number
  latencyMs: number
  latencyText: string
  ttftText: string
  tokensText: string
  fallbackLabel: string
  summary: string
}

export interface RouteGroupRecord {
  id: string
  code: string
  name: string
  customerName: string
  description: string
  strategy: string
  strategyLabel: string
  strategySummary: string
  status: 'enabled' | 'draft' | 'disabled'
  statusLabel: string
  published: boolean
  publishedAt: string
  publishedBy: string
  routes: RouteGroupRouteVo[]
  routeCodes: string[]
  routeCount: number
  routeSummary: string
  gatewayEntrances: RouteGroupEntranceVo[]
  entranceCodes: string[]
  entranceCount: number
  entranceSummary: string
  primaryRouteCode: string
  fallbackRouteCode: string
  entranceCode: string
  metrics: RouteGroupMetricsVo
  health: RouteGroupHealth
  healthLabel: string
  healthSummary: string
  lastDecisionAt: string
  decisions: RouteDecisionVo[]
  tags: string[]
  tagsText: string
  createdAt: string
  updatedAt: string
  operator: string
}

export interface RouteGroupTemplateVo {
  id: string
  name: string
  description: string
  strategy: string
  strategyLabel: string
  routeCodes: string[]
  routeSummary: string
  badge: string
}

export interface RouteGroupListResult {
  items: RouteGroupRecord[]
  total: number
  summary: {
    totalGroups: number
    publishedGroups: number
    gatewayEntranceCount: number
    requestsText: string
    successRateText: string
    failoverText: string
  }
  filters: {
    status: ChipFilterItem[]
    strategies: ChipFilterItem[]
  }
  templates: RouteGroupTemplateVo[]
}

export interface RouteGroupCreateRequest {
  routeCode?: string
  name?: string
  customerName?: string
  description?: string
  strategy?: string
  primaryRouteCode?: string
  fallbackRouteCode?: string
  entranceCode?: string
  routeCodes?: string[]
  entranceCodes?: string[]
  status?: string
}

export interface RouteMonitorGroupRowVo {
  code: string
  name: string
  customerName: string
  strategyLabel: string
  health: RouteGroupHealth
  healthLabel: string
  status: string
  statusLabel: string
  published: boolean
  publishedLabel: string
  routeSummary: string
  entranceSummary: string
  requestsText: string
  successRateText: string
  avgLatencyText: string
  p95LatencyText: string
  failoverText: string
  costText: string
  lastDecisionAt: string
}

export interface RouteMonitorModelExecutionVo {
  modelCode: string
  modelName: string
  providerCode: string
  providerName: string
  roleLabel: string
  weight: number
  priority: string
  status: string
  statusLabel: string
  requestsText: string
  sharePercent: number
  successRateText: string
  avgLatencyText: string
  p95LatencyText: string
  failedText: string
}

export interface RouteMonitorRouteRowVo {
  code: string
  name: string
  alias: string
  typeLabel: string
  path: string
  routeGroupCode: string
  routeGroupName: string
  strategyLabel: string
  status: string
  statusLabel: string
  health: RouteGroupHealth
  healthLabel: string
  healthSummary: string
  requestsText: string
  successRateText: string
  avgLatencyText: string
  p95LatencyText: string
  failoverRateText: string
  failoverCount: number
  failedRequests: number
  failedRequestsText: string
  tokensText: string
  costText: string
  modelsText: string
  modelsCount: number
  enabledModels: number
  lastDecisionAt: string
  lastOutcome: string
  lastModel: string
  lastProvider: string
  models: RouteMonitorModelExecutionVo[]
}

export interface RouteMonitorResult {
  summary: {
    requestsText: string
    activeGroups: number
    publishedGroups: number
    gatewayEntranceCount: number
    successRateText: string
    errorRateText: string
    failedRequests: number
    avgLatencyText: string
    p95LatencyText: string
    failoverCount: number
    failoverText: string
  }
  range?: { start: string; end: string; days: number }
  groups: RouteMonitorGroupRowVo[]
  routes: RouteMonitorRouteRowVo[]
  focusRoute: RouteMonitorRouteRowVo | null
  focusDecisions: RouteDecisionVo[]
  routeOptions: Array<{ value: string; label: string }>
  decisions: RouteDecisionVo[]
}

export interface RouteLiveBucketVo {
  time: string
  label: string
  requests: number
  errors: number
  latencyMs: number
}

export interface RouteLiveModelRuleVo {
  modelCode: string
  modelName: string
  providerName: string
  roleLabel: string
  weight: number
  priority: string
  statusLabel: string
}

export interface RouteLiveRouteVo {
  code: string
  name: string
  routeGroupCode: string
  routeGroupName: string
  strategy: string
  strategyLabel: string
  strategySummary: string
  decisionRules: string[]
  health: RouteGroupHealth
  healthLabel: string
  healthSummary: string
  rpm: number
  requests60s: number
  sharePercent: number
  successRateText: string
  avgLatencyText: string
  p50LatencyText: string
  p95LatencyText: string
  p99LatencyText: string
  primaryModel: string
  primaryProvider: string
  failoverCount: number
  spark: number[]
  models: RouteLiveModelRuleVo[]
}

export interface RouteLiveMinuteHistogramBucketVo {
  minute: string
  samples: number
  p50Ms: number
  p95Ms: number
  p99Ms: number
  avgMs: number
}

export interface RouteLiveLatencyHistogramVo {
  windowSeconds: number
  samples: number
  p50Ms: number
  p95Ms: number
  p99Ms: number
  avgMs: number
  minutes: RouteLiveMinuteHistogramBucketVo[]
}

export interface RouteLiveEventVo {
  id: string
  time: string
  routeCode: string
  routeName: string
  routeGroupCode: string
  routeGroupName: string
  gatewayEntrance: string
  modelName: string
  providerName: string
  outcome: 'success' | 'fallback' | 'failed'
  outcomeLabel: string
  httpStatus: number
  latencyMs: number
  latencyText: string
  ttftText: string
  fallbackLabel: string
  summary: string
  ruleCode: string
  ruleName: string
  ruleSummary: string
  ruleDetail: string
  steps: string[]
}

export interface RouteLiveStreamRangeVo {
  value: string
  label: string
  countText: string
  live: boolean
}

export interface RouteMonitorLiveResult {
  generatedAt: string
  windowSeconds: number
  streamRange: string
  streamRanges: RouteLiveStreamRangeVo[]
  summary: {
    rpm: number
    requests60s: number
    successRateText: string
    errorRateText: string
    avgLatencyText: string
    p50LatencyText: string
    p95LatencyText: string
    p99LatencyText: string
    failoverCount: number
    activeRoutes: number
    totalRoutes: number
    health: RouteGroupHealth
    healthLabel: string
  }
  buckets: RouteLiveBucketVo[]
  histogram: RouteLiveLatencyHistogramVo
  routes: RouteLiveRouteVo[]
  events: RouteLiveEventVo[]
  source?: 'MEMORY' | 'DATABASE'
  fallback?: boolean
}

export interface RouteMetricSeed {
  routeCode: string
  requests24h: number
  successRate: number
  avgLatencyMs: number
  p95LatencyMs: number
  failoverRate: number
  tokensText: string
  costText: string
}
