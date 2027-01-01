import type { RequestLogModel } from '@nexmux/nm-core'
import type {
  AvailabilityCompareRow,
  AvailabilityErrorRow,
  AvailabilityQualityRow,
  AvailabilityResult,
  ClientUsageRow,
  ModelUsageRow,
  ProviderUsageRow,
  UsageDistributionRow,
  UsageResult
} from '../domain/vo/stats.vo.js'
import {
  addLog,
  avgAttemptsOf,
  avgLatencyOf,
  avgUpstreamOf,
  cacheHitOf,
  compactText,
  countText,
  datesOf,
  dayKeyOf,
  emptyBucket,
  failoverRateOf,
  groupBy,
  logClientKey,
  logClientName,
  logModelKey,
  logModelName,
  logProviderKey,
  logProviderName,
  moneyText,
  successRateOf,
  ttftOf,
  usageDisplayOf,
  type MetricBucket,
  type StatsRange
} from './stats-helpers.js'

type UsageDimension = 'model' | 'provider' | 'client'

function bucketKey(log: RequestLogModel, dimension: UsageDimension): string {
  if (dimension === 'model') return logModelKey(log)
  if (dimension === 'provider') return logProviderKey(log)
  return logClientKey(log)
}

function bucketLabel(log: RequestLogModel, dimension: UsageDimension): string {
  if (dimension === 'model') return logModelName(log)
  if (dimension === 'provider') return logProviderName(log)
  return logClientName(log)
}

function rowOf(logs: RequestLogModel[], bucket: MetricBucket, first: RequestLogModel, dimension: UsageDimension) {
  const base = usageDisplayOf(bucket)
  if (dimension === 'model') {
    const row: ModelUsageRow = {
      ...base,
      key: logModelKey(first),
      model: logModelName(first),
      route: first.routeCode ?? '—'
    }
    return row
  }
  if (dimension === 'provider') {
    const row: ProviderUsageRow = { ...base, key: logProviderKey(first), provider: logProviderName(first) }
    return row
  }
  const row: ClientUsageRow = {
    ...base,
    key: logClientKey(first),
    code: logClientKey(first),
    name: logClientName(first),
    appKeyId: [...bucket.appKeys][0] ?? '—',
    quotaUsage: '—'
  }
  return row
}

export function buildUsage(logs: RequestLogModel[], range: StatsRange, dimension: UsageDimension): UsageResult<Record<string, unknown>> {
  const grouped = new Map<string, { bucket: MetricBucket; first: RequestLogModel }>()
  for (const log of logs) {
    const key = bucketKey(log, dimension)
    const existing = grouped.get(key)
    if (existing) addLog(existing.bucket, log)
    else {
      const bucket = emptyBucket()
      addLog(bucket, log)
      grouped.set(key, { bucket, first: log })
    }
  }
  const entries = [...grouped.entries()]
    .sort((left, right) => right[1].bucket.requests - left[1].bucket.requests)
  const items = entries.map(([, entry]) => rowOf(logs, entry.bucket, entry.first, dimension))
  const totalBucket = emptyBucket()
  for (const [, entry] of entries) mergeInto(totalBucket, entry.bucket)
  const totalRequests = totalBucket.requests
  const distribution: UsageDistributionRow[] = entries.map(([key, entry]) => ({
    key,
    label: bucketLabel(entry.first, dimension),
    model: bucketLabel(entry.first, dimension),
    requests: entry.bucket.requests,
    tokens: entry.bucket.totalTokens,
    cost: Math.round(entry.bucket.cost * 100) / 100,
    percent: totalRequests === 0 ? 0 : Math.round((entry.bucket.requests / totalRequests) * 1000) / 10
  }))
  const dates = datesOf(range)
  const trendMap = new Map<string, { requests: number; tokens: number; cost: number }>()
  for (const date of dates) trendMap.set(date, { requests: 0, tokens: 0, cost: 0 })
  const seriesMap = new Map<string, Map<string, { requests: number; tokens: number; cost: number }>>()
  for (const log of logs) {
    const date = dayKeyOf(log.requestedAt).slice(5)
    const target = trendMap.get(date)
    if (target) {
      target.requests += 1
      target.tokens += log.totalTokens
      target.cost += Number(log.cost ?? 0)
    }
    const label = bucketLabel(log, dimension)
    const byDate = seriesMap.get(label) ?? new Map()
    const cell = byDate.get(date) ?? { requests: 0, tokens: 0, cost: 0 }
    cell.requests += 1
    cell.tokens += log.totalTokens
    cell.cost += Number(log.cost ?? 0)
    byDate.set(date, cell)
    seriesMap.set(label, byDate)
  }
  const trend = dates.map((date) => {
    const value = trendMap.get(date) ?? { requests: 0, tokens: 0, cost: 0 }
    return { date, requests: value.requests, tokens: value.tokens, cost: Math.round(value.cost * 100) / 100 }
  })
  const seriesLabels = [...seriesMap.keys()]
  const trendSeriesData: Record<string, Array<Record<string, string | number>>> = {}
  for (const metric of ['requests', 'tokens', 'cost'] as const) {
    trendSeriesData[metric] = dates.map((date) => {
      const row: Record<string, string | number> = { date }
      for (const label of seriesLabels) {
        const cell = seriesMap.get(label)?.get(date)
        const value = cell ? cell[metric] : 0
        row[label] = metric === 'cost' ? Math.round(value * 100) / 100 : value
      }
      return row
    })
  }
  return {
    items: items as unknown as Array<Record<string, unknown>>,
    total: items.length,
    summary: {
      standard: moneyText(totalBucket.standard),
      billed: moneyText(totalBucket.billed),
      cost: moneyText(totalBucket.cost),
      requestsText: countText(totalBucket.requests),
      inputTokensText: compactText(totalBucket.inputTokens),
      outputTokensText: compactText(totalBucket.outputTokens),
      tokensText: compactText(totalBucket.totalTokens),
      cacheHitText: cacheHitOf(totalBucket),
      successRateText: successRateOf(totalBucket),
      avgLatencyText: avgLatencyOf(totalBucket),
      ttftText: ttftOf(totalBucket),
      failoverRateText: failoverRateOf(totalBucket),
      providerCount: items.length,
      entityCount: items.length
    },
    trend,
    trendKeys: { requests: ['requests'], tokens: ['tokens'], cost: ['cost'] },
    trendSeries: { keys: seriesLabels, data: trendSeriesData },
    distribution
  }
}

function mergeInto(target: MetricBucket, source: MetricBucket): void {
  target.requests += source.requests
  target.successes += source.successes
  target.inputTokens += source.inputTokens
  target.outputTokens += source.outputTokens
  target.totalTokens += source.totalTokens
  target.cacheReadTokens += source.cacheReadTokens
  target.cost += source.cost
  target.standard += source.standard
  target.billed += source.billed
  target.latencySum += source.latencySum
  target.latencies.push(...source.latencies)
  target.ttftSum += source.ttftSum
  target.ttftCount += source.ttftCount
  target.attempts += source.attempts
  target.failovers += source.failovers
  target.latenciesUpstream += source.latenciesUpstream
  target.upstreamCount += source.upstreamCount
}

function qualityRow(key: string, label: string, bucket: MetricBucket): AvailabilityQualityRow {
  return {
    key,
    provider: label,
    requests: countText(bucket.requests),
    errors: countText(bucket.failures),
    standard: moneyText(bucket.standard),
    billed: moneyText(bucket.billed),
    cost: moneyText(bucket.cost),
    successRate: successRateOf(bucket),
    avgLatency: avgLatencyOf(bucket),
    avgUpstream: avgUpstreamOf(bucket),
    avgAttempts: avgAttemptsOf(bucket),
    failoverRate: failoverRateOf(bucket)
  }
}

export function buildAvailability(logs: RequestLogModel[]): AvailabilityResult {
  const providerGroups = groupBy(logs, (log) => logProviderKey(log))
  const compareGroups = groupBy(logs, (log) => `${logModelKey(log)}@${logProviderKey(log)}`)
  const providers: AvailabilityQualityRow[] = [...providerGroups.entries()]
    .sort((left, right) => right[1].requests - left[1].requests)
    .map(([key, bucket]) => qualityRow(key, logProviderName(logs.find((log) => logProviderKey(log) === key)!), bucket))
  const compare: AvailabilityCompareRow[] = [...compareGroups.entries()]
    .sort((left, right) => right[1].requests - left[1].requests)
    .map(([key, bucket]) => {
      const first = logs.find((log) => `${logModelKey(log)}@${logProviderKey(log)}` === key)!
      const quality = qualityRow(key, logProviderName(first), bucket)
      return {
        key,
        model: logModelName(first),
        provider: logProviderName(first),
        modelKey: logModelKey(first),
        providerKey: logProviderKey(first),
        requests: quality.requests,
        standard: quality.standard,
        billed: quality.billed,
        cost: quality.cost,
        successRate: quality.successRate,
        avgLatency: quality.avgLatency,
        avgUpstream: quality.avgUpstream,
        avgAttempts: quality.avgAttempts,
        failoverRate: quality.failoverRate
      }
    })
  const errors: AvailabilityErrorRow[] = logs
    .filter((log) => log.status !== 'SUCCESS')
    .sort((left, right) => right.requestedAt.localeCompare(left.requestedAt))
    .slice(0, 50)
    .map((log) => ({
      id: log.requestId,
      time: `${log.requestedAt.slice(5, 10)} ${log.requestedAt.slice(11, 19)} UTC`,
      target: `${logModelName(log)} / ${logProviderName(log)}`,
      error: log.errorCode ?? log.errorType ?? 'ERROR'
    }))
  const total = emptyBucket()
  for (const [, bucket] of providerGroups) mergeInto(total, bucket)
  return {
    providers,
    compare,
    errors,
    summary: {
      requestsText: countText(total.requests),
      errorCountText: countText(total.failures),
      successRateText: successRateOf(total),
      avgLatencyText: avgLatencyOf(total),
      avgUpstreamText: avgUpstreamOf(total),
      failoverRateText: failoverRateOf(total),
      avgAttemptsText: avgAttemptsOf(total),
      providerCount: providers.length,
      modelCount: compare.length
    }
  }
}

export type { ModelUsageRow, ProviderUsageRow, ClientUsageRow }
