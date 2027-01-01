import type { MetricAggregateModel, RequestLogModel } from '@nexmux/nm-core'
import { logClientCode, logClientName, logModelCode, logModelName, logProviderCode, logProviderName } from '../../ops/mapper/ops.mapper.js'

export function parseNum(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

export function parseNumericText(value: string): number {
  const n = Number(value.replace(/[^0-9.-]/g, ''))
  return Number.isFinite(n) ? n : 0
}

export function countText(value: number): string {
  return Math.round(value).toLocaleString('en-US')
}

export function compactText(value: number): string {
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1000) return `${(value / 1000).toFixed(1)}K`
  return String(Math.round(value))
}

export function moneyText(value: number): string {
  return `$${value.toFixed(2)}`
}

export interface StatsRange {
  start: string
  end: string
  days: number
  from: Date
  to: Date
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export function parseRange(query: Record<string, unknown>, now = new Date()): StatsRange {
  const startText = typeof query.start === 'string' ? query.start.trim().slice(0, 10) : ''
  const endText = typeof query.end === 'string' ? query.end.trim().slice(0, 10) : ''
  let startMs = /^\d{4}-\d{2}-\d{2}$/.test(startText) ? Date.parse(`${startText}T00:00:00Z`) : Number.NaN
  let endMs = /^\d{4}-\d{2}-\d{2}$/.test(endText) ? Date.parse(`${endText}T00:00:00Z`) : Number.NaN
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    const today = new Date(`${isoDay(now)}T00:00:00Z`)
    endMs = today.getTime()
    startMs = endMs - 6 * 86_400_000
  }
  const maxDays = 90 * 86_400_000
  if (endMs - startMs > maxDays) startMs = endMs - maxDays
  const days = Math.min(90, Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1))
  return {
    start: new Date(startMs).toISOString().slice(0, 10),
    end: new Date(endMs).toISOString().slice(0, 10),
    days,
    from: new Date(startMs),
    to: new Date(endMs + 86_399_999)
  }
}

export function datesOf(range: StatsRange): string[] {
  const dates: string[] = []
  const start = Date.parse(`${range.start}T00:00:00Z`)
  for (let i = 0; i < range.days; i += 1) dates.push(new Date(start + i * 86_400_000).toISOString().slice(5, 10))
  return dates
}

export function dayKeyOf(iso: string): string {
  return iso.slice(0, 10)
}

export interface MetricBucket {
  requests: number
  successes: number
  failures: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  cacheReadTokens: number
  cost: number
  standard: number
  billed: number
  latencySum: number
  latencyCount: number
  latencies: number[]
  /** Precomputed p95 (from aggregated buckets that do not carry raw samples). */
  p95Ms?: number
  ttftSum: number
  ttftCount: number
  attempts: number
  failovers: number
  latenciesUpstream: number
  upstreamCount: number
  appKeys: Set<string>
}

export function emptyBucket(): MetricBucket {
  return {
    requests: 0,
    successes: 0,
    failures: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cacheReadTokens: 0,
    cost: 0,
    standard: 0,
    billed: 0,
    latencySum: 0,
    latencyCount: 0,
    latencies: [],
    ttftSum: 0,
    ttftCount: 0,
    attempts: 0,
    failovers: 0,
    latenciesUpstream: 0,
    upstreamCount: 0,
    appKeys: new Set()
  }
}

export function addLog(bucket: MetricBucket, log: RequestLogModel): void {
  bucket.requests += 1
  if (log.status === 'SUCCESS') bucket.successes += 1
  else bucket.failures += 1
  bucket.inputTokens += log.inputTokens
  bucket.outputTokens += log.outputTokens
  bucket.totalTokens += log.totalTokens
  const usage = (log.usage ?? {}) as Record<string, unknown>
  bucket.cacheReadTokens += parseNum(usage.cacheReadTokens)
  const cost = parseNum(log.cost)
  bucket.cost += cost
  const costDetail = (log.costDetail ?? {}) as Record<string, unknown>
  bucket.standard += costDetail.standardCost !== undefined ? parseNum(costDetail.standardCost) : cost
  bucket.billed += parseNum(log.billed)
  if (log.latencyMs !== null) {
    bucket.latencySum += log.latencyMs
    bucket.latencyCount += 1
    bucket.latencies.push(log.latencyMs)
  }
  if (log.ttftMs !== null) {
    bucket.ttftSum += log.ttftMs
    bucket.ttftCount += 1
  }
  bucket.attempts += log.attempts
  if (log.failover) bucket.failovers += 1
  const attempts = ((log.trace ?? {}) as Record<string, unknown>).attempts
  if (Array.isArray(attempts)) {
    for (const item of attempts) {
      const row = item as Record<string, unknown>
      if (typeof row.latencyMs === 'number') {
        bucket.latenciesUpstream += row.latencyMs
        bucket.upstreamCount += 1
      }
    }
  }
  if (log.appKeyId) bucket.appKeys.add(log.appKeyId)
}

export function mergeBucket(target: MetricBucket, source: MetricBucket): void {
  target.requests += source.requests
  target.successes += source.successes
  target.failures += source.failures
  target.inputTokens += source.inputTokens
  target.outputTokens += source.outputTokens
  target.totalTokens += source.totalTokens
  target.cacheReadTokens += source.cacheReadTokens
  target.cost += source.cost
  target.standard += source.standard
  target.billed += source.billed
  target.latencySum += source.latencySum
  target.latencyCount += source.latencyCount
  target.latencies.push(...source.latencies)
  if (source.p95Ms !== undefined) target.p95Ms = target.p95Ms === undefined ? source.p95Ms : Math.max(target.p95Ms, source.p95Ms)
  target.ttftSum += source.ttftSum
  target.ttftCount += source.ttftCount
  target.attempts += source.attempts
  target.failovers += source.failovers
  target.latenciesUpstream += source.latenciesUpstream
  target.upstreamCount += source.upstreamCount
  for (const key of source.appKeys) target.appKeys.add(key)
}

export function successRateOf(bucket: MetricBucket): string {
  return bucket.requests === 0 ? '—' : `${((bucket.successes / bucket.requests) * 100).toFixed(1)}%`
}

export function avgLatencyOf(bucket: MetricBucket): string {
  if (bucket.latencyCount === 0) return '—'
  return `${Math.round(bucket.latencySum / bucket.latencyCount)}ms`
}

export function p95Of(bucket: MetricBucket): string {
  if (bucket.latencies.length > 0) {
    const sorted = [...bucket.latencies].sort((a, b) => a - b)
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.95) - 1))
    return `${sorted[index]}ms`
  }
  if (bucket.p95Ms !== undefined) return `${Math.round(bucket.p95Ms)}ms`
  return '—'
}

export function failoverRateOf(bucket: MetricBucket): string {
  return bucket.requests === 0 ? '—' : `${((bucket.failovers / bucket.requests) * 100).toFixed(1)}%`
}

export function avgAttemptsOf(bucket: MetricBucket): string {
  return bucket.requests === 0 ? '—' : (bucket.attempts / bucket.requests).toFixed(2)
}

export function avgUpstreamOf(bucket: MetricBucket): string {
  return bucket.upstreamCount === 0 ? '—' : `${Math.round(bucket.latenciesUpstream / bucket.upstreamCount)}ms`
}

export function ttftOf(bucket: MetricBucket): string {
  return bucket.ttftCount === 0 ? '—' : `${Math.round(bucket.ttftSum / bucket.ttftCount)}ms`
}

export function cacheHitOf(bucket: MetricBucket): string {
  const denom = bucket.inputTokens + bucket.cacheReadTokens
  return denom === 0 ? '—' : `${((bucket.cacheReadTokens / denom) * 100).toFixed(1)}%`
}

export function usageDisplayOf(bucket: MetricBucket): {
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
} {
  return {
    requests: countText(bucket.requests),
    inputCompact: compactText(bucket.inputTokens),
    inputRaw: countText(bucket.inputTokens),
    outputCompact: compactText(bucket.outputTokens),
    outputRaw: countText(bucket.outputTokens),
    cacheHit: cacheHitOf(bucket),
    standard: moneyText(bucket.standard),
    billed: moneyText(bucket.billed),
    cost: moneyText(bucket.cost),
    avgBilled: `$${(bucket.billed / Math.max(1, bucket.requests)).toFixed(4)}`,
    successRate: successRateOf(bucket),
    avgLatency: avgLatencyOf(bucket),
    ttft: ttftOf(bucket),
    avgUpstream: avgUpstreamOf(bucket),
    tps:
      bucket.latencyCount === 0
        ? '—'
        : (bucket.outputTokens / Math.max(1, bucket.latencySum / 1000)).toFixed(1),
    failoverRate: failoverRateOf(bucket),
    avgAttempts: avgAttemptsOf(bucket)
  }
}

export function groupBy<K>(logs: RequestLogModel[], keyOf: (log: RequestLogModel) => K): Map<K, MetricBucket> {
  const groups = new Map<K, MetricBucket>()
  for (const log of logs) {
    const key = keyOf(log)
    const bucket = groups.get(key) ?? emptyBucket()
    addLog(bucket, log)
    groups.set(key, bucket)
  }
  return groups
}

/** One UTC day of statistics: aggregated DAY rows for complete days or raw logs for partial days. */
export interface StatsDaySource {
  /** UTC date `YYYY-MM-DD`. */
  date: string
  rows: MetricAggregateModel[]
  logs: RequestLogModel[]
}

export interface AggregateLabels {
  name?: string
  code?: string
  route?: string
  modelKey?: string
  modelName?: string
  providerKey?: string
  providerName?: string
}

export function aggregateLabels(metrics: Record<string, unknown>): AggregateLabels {
  const raw = metrics.labels
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const labels = raw as Record<string, unknown>
  const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)
  return {
    name: text(labels.name),
    code: text(labels.code),
    route: text(labels.route),
    modelKey: text(labels.modelKey),
    modelName: text(labels.modelName),
    providerKey: text(labels.providerKey),
    providerName: text(labels.providerName)
  }
}

/** Rebuild a MetricBucket from a rollup `metricsJson` payload (schemaVersion 2 with latency counts). */
export function metricBucketFromAggregate(metrics: Record<string, unknown>): MetricBucket {
  const bucket = emptyBucket()
  const num = (key: string): number => parseNum(metrics[key])
  bucket.requests = num('requests')
  bucket.successes = num('success')
  bucket.failures = num('errors')
  bucket.inputTokens = num('inputTokens')
  bucket.outputTokens = num('outputTokens')
  bucket.totalTokens = num('totalTokens')
  bucket.cacheReadTokens = num('cacheReadTokens')
  bucket.cost = num('cost')
  bucket.standard = metrics.standard !== undefined ? num('standard') : bucket.cost
  bucket.billed = num('billed')
  bucket.latencySum = num('latencySum')
  bucket.latencyCount = num('latencyCount')
  if (metrics.latencyCount === undefined && bucket.requests > 0 && metrics.avgLatencyMs !== undefined) {
    bucket.latencySum = num('avgLatencyMs') * bucket.requests
    bucket.latencyCount = bucket.requests
  }
  if (metrics.p95LatencyMs !== undefined) bucket.p95Ms = num('p95LatencyMs')
  bucket.ttftSum = num('ttftSum')
  bucket.ttftCount = num('ttftCount')
  if (metrics.ttftCount === undefined && metrics.avgTtftMs !== undefined) {
    bucket.ttftCount = bucket.requests
    bucket.ttftSum = num('avgTtftMs') * bucket.requests
  }
  bucket.attempts = num('attempts')
  bucket.failovers = num('failovers')
  bucket.latenciesUpstream = num('latenciesUpstream')
  bucket.upstreamCount = num('upstreamCount')
  if (Array.isArray(metrics.appKeys)) {
    for (const key of metrics.appKeys) if (typeof key === 'string' && key !== '') bucket.appKeys.add(key)
  }
  return bucket
}

export function logClientKey(log: RequestLogModel): string {
  return logClientCode(log) || 'unknown'
}

export function logProviderKey(log: RequestLogModel): string {
  return logProviderCode(log) || 'unknown'
}

export function logModelKey(log: RequestLogModel): string {
  return logModelCode(log) || 'unknown'
}

export { logClientName, logModelName, logProviderName }
