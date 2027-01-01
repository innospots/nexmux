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
  aggregateLabels,
  avgAttemptsOf,
  avgLatencyOf,
  avgUpstreamOf,
  cacheHitOf,
  compactText,
  countText,
  datesOf,
  emptyBucket,
  failoverRateOf,
  logClientKey,
  logClientName,
  logModelKey,
  logModelName,
  logProviderKey,
  logProviderName,
  mergeBucket,
  metricBucketFromAggregate,
  moneyText,
  successRateOf,
  ttftOf,
  usageDisplayOf,
  type MetricBucket,
  type StatsDaySource,
  type StatsRange
} from './stats-helpers.js'

type UsageDimension = 'model' | 'provider' | 'client'

const DIMENSION_TYPE: Record<UsageDimension, string> = {
  model: 'MODEL',
  provider: 'PROVIDER',
  client: 'CLIENT'
}

interface UsageGroup {
  key: string
  label: string
  route?: string
  bucket: MetricBucket
}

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

function usageRowOf(entry: UsageGroup, dimension: UsageDimension): Record<string, unknown> {
  const base = usageDisplayOf(entry.bucket)
  if (dimension === 'model') {
    const row: ModelUsageRow = { ...base, key: entry.key, model: entry.label, route: entry.route ?? '—' }
    return row as unknown as Record<string, unknown>
  }
  if (dimension === 'provider') {
    const row: ProviderUsageRow = { ...base, key: entry.key, provider: entry.label }
    return row as unknown as Record<string, unknown>
  }
  const row: ClientUsageRow = {
    ...base,
    key: entry.key,
    code: entry.key,
    name: entry.label,
    appKeyId: [...entry.bucket.appKeys][0] ?? '—',
    quotaUsage: '—'
  }
  return row as unknown as Record<string, unknown>
}

function usageGroupsOfDay(day: StatsDaySource, dimension: UsageDimension): Map<string, UsageGroup> {
  const groups = new Map<string, UsageGroup>()
  for (const log of day.logs) {
    const key = bucketKey(log, dimension)
    let entry = groups.get(key)
    if (entry === undefined) {
      entry = {
        key,
        label: bucketLabel(log, dimension),
        ...(dimension === 'model' ? { route: log.routeCode ?? '—' } : {}),
        bucket: emptyBucket()
      }
      groups.set(key, entry)
    }
    addLog(entry.bucket, log)
  }
  const type = DIMENSION_TYPE[dimension]
  for (const row of day.rows) {
    if (row.dimensionType !== type) continue
    const labels = aggregateLabels(row.metrics)
    const bucket = metricBucketFromAggregate(row.metrics)
    const existing = groups.get(row.dimensionKey)
    if (existing !== undefined) {
      mergeBucket(existing.bucket, bucket)
    } else {
      groups.set(row.dimensionKey, {
        key: row.dimensionKey,
        label: labels.name ?? row.dimensionKey,
        ...(dimension === 'model' ? { route: labels.route ?? '—' } : {}),
        bucket
      })
    }
  }
  return groups
}

export function buildUsageFromDays(
  days: StatsDaySource[],
  range: StatsRange,
  dimension: UsageDimension
): UsageResult<Record<string, unknown>> {
  const dayGroups = new Map<string, Map<string, UsageGroup>>()
  for (const day of days) dayGroups.set(day.date.slice(5), usageGroupsOfDay(day, dimension))

  const combined = new Map<string, UsageGroup>()
  for (const day of days) {
    for (const [key, entry] of usageGroupsOfDay(day, dimension)) {
      const existing = combined.get(key)
      if (existing !== undefined) {
        mergeBucket(existing.bucket, entry.bucket)
      } else {
        const bucket = emptyBucket()
        mergeBucket(bucket, entry.bucket)
        combined.set(key, { ...entry, bucket })
      }
    }
  }
  const entries = [...combined.values()].sort(
    (left, right) => right.bucket.requests - left.bucket.requests || left.key.localeCompare(right.key)
  )
  const items = entries.map((entry) => usageRowOf(entry, dimension))
  const totalBucket = emptyBucket()
  for (const entry of entries) mergeBucket(totalBucket, entry.bucket)
  const totalRequests = totalBucket.requests
  const distribution: UsageDistributionRow[] = entries.map((entry) => ({
    key: entry.key,
    label: entry.label,
    model: entry.label,
    requests: entry.bucket.requests,
    tokens: entry.bucket.totalTokens,
    cost: Math.round(entry.bucket.cost * 100) / 100,
    percent: totalRequests === 0 ? 0 : Math.round((entry.bucket.requests / totalRequests) * 1000) / 10
  }))

  const dates = datesOf(range)
  const trendMap = new Map<string, { requests: number; tokens: number; cost: number }>()
  for (const date of dates) trendMap.set(date, { requests: 0, tokens: 0, cost: 0 })
  const seriesMap = new Map<string, Map<string, { requests: number; tokens: number; cost: number }>>()
  for (const date of dates) {
    const groups = dayGroups.get(date)
    if (groups === undefined) continue
    const trend = trendMap.get(date)!
    for (const entry of groups.values()) {
      trend.requests += entry.bucket.requests
      trend.tokens += entry.bucket.totalTokens
      trend.cost += entry.bucket.cost
      const byDate = seriesMap.get(entry.label) ?? new Map<string, { requests: number; tokens: number; cost: number }>()
      const cell = byDate.get(date) ?? { requests: 0, tokens: 0, cost: 0 }
      cell.requests += entry.bucket.requests
      cell.tokens += entry.bucket.totalTokens
      cell.cost += entry.bucket.cost
      byDate.set(date, cell)
      seriesMap.set(entry.label, byDate)
    }
  }
  const trend = dates.map((date) => {
    const value = trendMap.get(date) ?? { requests: 0, tokens: 0, cost: 0 }
    return { date, requests: value.requests, tokens: value.tokens, cost: Math.round(value.cost * 100) / 100 }
  })
  const seriesLabels = [...seriesMap.keys()].sort()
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
    items,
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

interface ProviderGroup {
  key: string
  label: string
  bucket: MetricBucket
}

interface CompareGroup {
  key: string
  model: string
  modelKey: string
  provider: string
  providerKey: string
  bucket: MetricBucket
}

function availabilityGroupsOfDay(day: StatsDaySource): { providers: Map<string, ProviderGroup>; compare: Map<string, CompareGroup> } {
  const providers = new Map<string, ProviderGroup>()
  const compare = new Map<string, CompareGroup>()
  const addProvider = (key: string, label: string, log?: RequestLogModel, bucket?: MetricBucket): void => {
    let entry = providers.get(key)
    if (entry === undefined) {
      entry = { key, label, bucket: emptyBucket() }
      providers.set(key, entry)
    }
    if (log !== undefined) addLog(entry.bucket, log)
    if (bucket !== undefined) mergeBucket(entry.bucket, bucket)
  }
  const addCompare = (
    key: string,
    info: { model: string; modelKey: string; provider: string; providerKey: string },
    log?: RequestLogModel,
    bucket?: MetricBucket
  ): void => {
    let entry = compare.get(key)
    if (entry === undefined) {
      entry = { key, ...info, bucket: emptyBucket() }
      compare.set(key, entry)
    }
    if (log !== undefined) addLog(entry.bucket, log)
    if (bucket !== undefined) mergeBucket(entry.bucket, bucket)
  }
  for (const log of day.logs) {
    const providerKey = logProviderKey(log)
    const modelKey = logModelKey(log)
    addProvider(providerKey, logProviderName(log), log)
    addCompare(
      `${modelKey}@${providerKey}`,
      { model: logModelName(log), modelKey, provider: logProviderName(log), providerKey },
      log
    )
  }
  for (const row of day.rows) {
    const labels = aggregateLabels(row.metrics)
    if (row.dimensionType === 'PROVIDER') {
      addProvider(row.dimensionKey, labels.name ?? row.dimensionKey, undefined, metricBucketFromAggregate(row.metrics))
    } else if (row.dimensionType === 'MODEL_PROVIDER') {
      const providerKey = labels.providerKey ?? row.dimensionKey.split('@')[1] ?? row.dimensionKey
      const modelKey = labels.modelKey ?? row.dimensionKey.split('@')[0] ?? row.dimensionKey
      addCompare(
        row.dimensionKey,
        {
          model: labels.modelName ?? modelKey,
          modelKey,
          provider: labels.providerName ?? providerKey,
          providerKey
        },
        undefined,
        metricBucketFromAggregate(row.metrics)
      )
    }
  }
  return { providers, compare }
}

export function buildAvailabilityFromDays(days: StatsDaySource[], errorLogs: RequestLogModel[]): AvailabilityResult {
  const providerTotals = new Map<string, ProviderGroup>()
  const compareTotals = new Map<string, CompareGroup>()
  for (const day of days) {
    const { providers, compare } = availabilityGroupsOfDay(day)
    for (const [key, entry] of providers) {
      const target = providerTotals.get(key)
      if (target === undefined) {
        const bucket = emptyBucket()
        mergeBucket(bucket, entry.bucket)
        providerTotals.set(key, { ...entry, bucket })
      } else {
        mergeBucket(target.bucket, entry.bucket)
      }
    }
    for (const [key, entry] of compare) {
      const target = compareTotals.get(key)
      if (target === undefined) {
        const bucket = emptyBucket()
        mergeBucket(bucket, entry.bucket)
        compareTotals.set(key, { ...entry, bucket })
      } else {
        mergeBucket(target.bucket, entry.bucket)
      }
    }
  }
  const providerRows = [...providerTotals.values()].sort(
    (left, right) => right.bucket.requests - left.bucket.requests || left.key.localeCompare(right.key)
  )
  const providers: AvailabilityQualityRow[] = providerRows.map((entry) => qualityRow(entry.key, entry.label, entry.bucket))
  const compareRows = [...compareTotals.values()].sort(
    (left, right) => right.bucket.requests - left.bucket.requests || left.key.localeCompare(right.key)
  )
  const compare: AvailabilityCompareRow[] = compareRows.map((entry) => {
    const quality = qualityRow(entry.key, entry.provider, entry.bucket)
    return {
      key: entry.key,
      model: entry.model,
      provider: entry.provider,
      modelKey: entry.modelKey,
      providerKey: entry.providerKey,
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
  const errors: AvailabilityErrorRow[] = errorLogs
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
  for (const entry of providerRows) mergeBucket(total, entry.bucket)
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

/** Convert raw request logs into day sources for the log-only fallback path. */
export function daysFromLogs(logs: RequestLogModel[], range: StatsRange): StatsDaySource[] {
  const start = Date.parse(`${range.start}T00:00:00Z`)
  const days: StatsDaySource[] = []
  const byDate = new Map<string, RequestLogModel[]>()
  for (let index = 0; index < range.days; index += 1) {
    const date = new Date(start + index * 86_400_000).toISOString().slice(0, 10)
    byDate.set(date, [])
    days.push({ date, rows: [], logs: [] })
  }
  for (const log of logs) {
    const target = byDate.get(log.requestedAt.slice(0, 10))
    if (target !== undefined) target.push(log)
  }
  return days.map((day) => ({ date: day.date, rows: [], logs: byDate.get(day.date) ?? [] }))
}

export type { ModelUsageRow, ProviderUsageRow, ClientUsageRow }
