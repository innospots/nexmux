import type { SelectOption } from '../../../shared/domain/vo/common.vo.js'

export interface DashboardDeltaVo {
  text: string
  direction: 'up' | 'down'
  tone: 'positive' | 'negative' | 'neutral'
}

export interface DashboardTrendSummaryVo {
  title: string
  totalLabel: string
  total: string
  avg: string
  peak: string
  peakDate: string
  low: string
}

export interface DashboardModelRowVo {
  name: string
  requestsText: string
  percent: number
  tokensText: string
  costText: string
  successRate: string
  avgLatency: string
}

export interface DashboardProviderRowVo {
  name: string
  requestsText: string
  percent: number
  costText: string
  successRate: string
  avgLatency: string
}

export interface DashboardGatewayRowVo {
  name: string
  requestsText: string
  percent: number
  tokensText: string
  costText: string
}

export interface DashboardData {
  range: { start: string; end: string; days: number }
  metricKeys: Record<string, string[]>
  stats: {
    requests: string
    activeGateways: number
    tokens: string
    inputTokensText: string
    outputTokensText: string
    successRate: string
    failures: string
    errorRate: string
    avgLatency: number
    upstreamLatencyText: string
    failoverRateText: string
    avgDailyRequests: string
    cost: string
    avgCost: string
    deltas: {
      requests: DashboardDeltaVo
      successRate: DashboardDeltaVo
      avgLatency: DashboardDeltaVo
      cost: DashboardDeltaVo
    }
  }
  trend: Array<{
    t: string
    requests: number
    tokens: number
    cost: number
    latency: number
    请求量: number
    Token: number
    费用: number
    '延迟 (ms)': number
  }>
  trendSummary: Record<'requests' | 'tokens' | 'cost' | 'latency', DashboardTrendSummaryVo>
  models: DashboardModelRowVo[]
  providers: DashboardProviderRowVo[]
  gateways: DashboardGatewayRowVo[]
}

export interface UsageDisplayRow {
  key: string
  requests: string
  inputCompact: string
  inputRaw: string
  outputCompact: string
  outputRaw: string
  cacheHit: string
  standard: string
  billed: string
  cost: string
  avgBilled: string
  successRate: string
  avgLatency: string
  ttft: string
  avgUpstream: string
  tps: string
  failoverRate: string
  avgAttempts: string
}

export interface ModelUsageRow extends UsageDisplayRow {
  model: string
  route: string
}

export interface ProviderUsageRow extends UsageDisplayRow {
  provider: string
}

export interface ClientUsageRow extends UsageDisplayRow {
  code: string
  name: string
  appKeyId: string
  quotaUsage: string
}

export interface UsageSummaryVo {
  standard: string
  billed: string
  cost: string
  requestsText?: string
  inputTokensText?: string
  outputTokensText?: string
  tokensText?: string
  cacheHitText?: string
  successRateText?: string
  avgLatencyText?: string
  ttftText?: string
  failoverRateText?: string
  providerCount?: number
  entityCount?: number
}

export interface UsageTrendPoint {
  date: string
  requests: number
  tokens: number
  cost: number
}

export interface UsageDistributionRow {
  key: string
  label: string
  model: string
  requests: number
  tokens: number
  cost: number
  percent: number
}

export interface UsageTrendSeries {
  keys: string[]
  data: Record<string, Array<Record<string, string | number>>>
}

export interface UsageResult<T> {
  items: T[]
  total: number
  summary: UsageSummaryVo
  trend?: UsageTrendPoint[]
  trendKeys?: Record<string, string[]>
  trendSeries?: UsageTrendSeries
  distribution?: UsageDistributionRow[]
}

export interface AvailabilityQualityRow {
  key: string
  provider: string
  requests: string
  errors: string
  standard: string
  billed: string
  cost: string
  successRate: string
  avgLatency: string
  avgUpstream: string
  avgAttempts: string
  failoverRate: string
}

export interface AvailabilityCompareRow {
  key: string
  model: string
  provider: string
  modelKey?: string
  providerKey?: string
  requests: string
  standard: string
  billed: string
  cost: string
  successRate: string
  avgLatency: string
  avgUpstream: string
  avgAttempts: string
  failoverRate: string
}

export interface AvailabilityErrorRow {
  id: string
  time: string
  target: string
  error: string
}

export interface AvailabilitySummaryVo {
  requestsText: string
  errorCountText: string
  successRateText: string
  avgLatencyText: string
  avgUpstreamText: string
  failoverRateText: string
  avgAttemptsText: string
  providerCount: number
  modelCount: number
}

export interface AvailabilityResult {
  providers: AvailabilityQualityRow[]
  compare: AvailabilityCompareRow[]
  errors: AvailabilityErrorRow[]
  summary?: AvailabilitySummaryVo
}

export interface SessionUsageSeed {
  id: string
  title: string
  agent: string
  model: string
  modelKey: string
  project: string
  gatewayCode: string
  gatewayName: string
  providerCode: string
  providerName: string
  routeCode: string
  routeName: string
  requests: number
  messages: number
  inputTokens: number
  outputTokens: number
  costUsd: number
  cacheHitRate: string
  durationMinutes: number
  status: string
  updatedAt: string
}

export interface SessionUsageRowVo {
  id: string
  title: string
  agent: string
  model: string
  modelKey: string
  project: string
  gatewayCode: string
  gatewayName: string
  providerCode: string
  providerName: string
  routeCode: string
  routeName: string
  requestsText: string
  messagesText: string
  inputTokensText: string
  outputTokensText: string
  totalTokensText: string
  cacheHitRate: string
  costText: string
  durationText: string
  status: string
  updatedAt: string
}

export interface SessionUsageSummaryVo {
  sessionsText: string
  tokensText: string
  costText: string
  cacheHitRateText: string
  avgDurationText: string
  projectCountText: string
}

export interface SessionTrendPoint {
  date: string
  tokens: number
  requests: number
  cost: number
  sessions: number
}

export interface SessionUsageResult {
  items: SessionUsageRowVo[]
  total: number
  summary: SessionUsageSummaryVo
  trend: SessionTrendPoint[]
  trendKeys: Record<string, string[]>
  modelDistribution: Array<{ label: string; tokens: number; requests: number; cost: number; percent: number }>
  agentDistribution: Array<{ label: string; sessions: number; tokens: number; cost: number; percent: number }>
  projectDistribution: Array<{ label: string; tokens: number; cost: number; sessions: number; percent: number }>
  toolUsage: Array<{ label: string; calls: number; percent: number }>
  agentOptions: SelectOption[]
  modelOptions: SelectOption[]
  gateways: SelectOption[]
  providers: SelectOption[]
  routes: SelectOption[]
}
