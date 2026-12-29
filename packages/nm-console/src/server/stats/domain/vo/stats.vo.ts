export interface DashboardData {
  realtime: { rpm: number; tpm: string }
  metricKeys: Record<string, string[]>
  stats: {
    requests: string
    activeGateways: number
    tokens: string
    successRate: string
    failures: string
    errorRate: string
    avgLatency: number
    cost: string
    avgCost: string
  }
  trend: Array<{ t: string; requests: number; tokens: number; cost: number; latency: number }>
  models: Array<{ name: string; percent: number }>
  gateways: Array<{ name: string; percent: number }>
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

export interface UsageResult<T> {
  items: T[]
  total: number
  summary: { standard: string; billed: string; cost: string }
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

export interface AvailabilityResult {
  providers: AvailabilityQualityRow[]
  compare: AvailabilityCompareRow[]
  errors: AvailabilityErrorRow[]
}
