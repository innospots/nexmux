import type { RequestLogModel } from '@nexmux/nm-core'
import type { DashboardData, DashboardDeltaVo, DashboardTrendSummaryVo } from '../domain/vo/stats.vo.js'
import {
  addLog,
  avgUpstreamOf,
  compactText,
  countText,
  datesOf,
  emptyBucket,
  failoverRateOf,
  logClientKey,
  mergeBucket,
  metricBucketFromAggregate,
  moneyText,
  type MetricBucket,
  type StatsDaySource,
  type StatsRange
} from './stats-helpers.js'
import { buildAvailabilityFromDays, buildUsageFromDays } from './stats-usage.builder.js'

function deltaOf(value: number, unit: '%' | 'pp', tone: DashboardDeltaVo['tone']): DashboardDeltaVo {
  const upward = value >= 0
  return {
    text: `${upward ? '↑' : '↓'} ${upward ? '+' : ''}${value.toFixed(1)}${unit}`,
    direction: upward ? 'up' : 'down',
    tone
  }
}

function percentDelta(current: number, previous: number): number {
  if (previous === 0) return current === 0 ? 0 : 100
  return ((current - previous) / previous) * 100
}

function parseNumeric(text: string): number {
  const parsed = Number(text.replace(/[^0-9.-]/g, ''))
  return Number.isFinite(parsed) ? parsed : 0
}

function trendSummaryOf(
  title: string,
  totalLabel: string,
  values: number[],
  dates: string[],
  formatter: (value: number) => string,
  unit: string
): DashboardTrendSummaryVo {
  const peakIndex = values.reduce((best, value, index) => (value > (values[best] ?? 0) ? index : best), 0)
  const total = values.reduce((sum, value) => sum + value, 0)
  return {
    title,
    totalLabel,
    total: formatter(total),
    avg: `${formatter(total / Math.max(1, values.length))}${unit}/天`,
    peak: formatter(values[peakIndex] ?? 0),
    peakDate: dates[peakIndex] ?? '—',
    low: formatter(values.length === 0 ? 0 : Math.min(...values))
  }
}

function dayBucketOf(day: StatsDaySource): { bucket: MetricBucket; clientKeys: Set<string> } {
  const bucket = emptyBucket()
  const clientKeys = new Set<string>()
  for (const log of day.logs) {
    addLog(bucket, log)
    const key = logClientKey(log)
    if (key && key !== 'unknown') clientKeys.add(key)
  }
  for (const row of day.rows) {
    const metricsBucket = metricBucketFromAggregate(row.metrics)
    if (row.dimensionType === 'TOTAL') mergeBucket(bucket, metricsBucket)
    else if (row.dimensionType === 'CLIENT' && row.dimensionKey !== '') clientKeys.add(row.dimensionKey)
  }
  return { bucket, clientKeys }
}

function totalBucketOfDays(days: StatsDaySource[]): MetricBucket {
  const total = emptyBucket()
  for (const day of days) mergeBucket(total, dayBucketOf(day).bucket)
  return total
}

export interface DashboardSourceInput {
  range: StatsRange
  previousRange: StatsRange
  days: StatsDaySource[]
  previousDays: StatsDaySource[]
  errorLogs: RequestLogModel[]
}

export function buildDashboardFromDays(input: DashboardSourceInput): DashboardData {
  const { range, days } = input
  const dayBuckets = new Map<string, MetricBucket>()
  const activeGateways = new Set<string>()
  for (const day of days) {
    const { bucket, clientKeys } = dayBucketOf(day)
    dayBuckets.set(day.date.slice(5), bucket)
    for (const key of clientKeys) activeGateways.add(key)
  }
  const total = totalBucketOfDays(days)
  const previous = totalBucketOfDays(input.previousDays)
  const availability = buildAvailabilityFromDays(days, input.errorLogs)
  const modelUsage = buildUsageFromDays(days, range, 'model')
  const providerUsage = buildUsageFromDays(days, range, 'provider')
  const clientUsage = buildUsageFromDays(days, range, 'client')
  const dates = datesOf(range)
  const requestValues = dates.map((date) => dayBuckets.get(date)?.requests ?? 0)
  const tokenValues = dates.map((date) => dayBuckets.get(date)?.totalTokens ?? 0)
  const costValues = dates.map((date) => Math.round((dayBuckets.get(date)?.cost ?? 0) * 100) / 100)
  const latencyValues = dates.map((date) => {
    const bucket = dayBuckets.get(date)
    return bucket && bucket.latencyCount > 0 ? Math.round(bucket.latencySum / bucket.latencyCount) : 0
  })
  const trend = dates.map((date, index) => ({
    t: date,
    requests: requestValues[index] ?? 0,
    tokens: tokenValues[index] ?? 0,
    cost: costValues[index] ?? 0,
    latency: latencyValues[index] ?? 0,
    请求量: requestValues[index] ?? 0,
    Token: tokenValues[index] ?? 0,
    费用: costValues[index] ?? 0,
    '延迟 (ms)': latencyValues[index] ?? 0
  }))
  const requestsDelta = percentDelta(total.requests, previous.requests)
  const successRate = total.requests === 0 ? 0 : (total.successes / total.requests) * 100
  const previousSuccessRate = previous.requests === 0 ? 0 : (previous.successes / previous.requests) * 100
  const successDelta = successRate - previousSuccessRate
  const prevLatency = previous.latencyCount === 0 ? 0 : previous.latencySum / previous.latencyCount
  const currLatency = total.latencyCount === 0 ? 0 : total.latencySum / total.latencyCount
  const latencyDelta = prevLatency === 0 ? 0 : ((currLatency - prevLatency) / prevLatency) * 100
  const costDelta = percentDelta(total.cost, previous.cost)
  const percentOfDistribution = (rows: Array<{ label: string; percent: number }> | undefined, label: string): number =>
    rows?.find((row) => row.label === label)?.percent ?? 0
  const models = (modelUsage.items as Array<Record<string, unknown>>).map((row) => {
    const label = String(row.model ?? row.key ?? '')
    const availabilityRow = availability.compare.find((item) => item.model === label)
    return {
      name: label,
      requestsText: String(row.requests ?? '0'),
      percent: percentOfDistribution(modelUsage.distribution, label),
      tokensText: compactText(parseNumeric(String(row.inputRaw ?? '0')) + parseNumeric(String(row.outputRaw ?? '0'))),
      costText: String(row.cost ?? '$0.00'),
      successRate: availabilityRow?.successRate ?? String(row.successRate ?? '—'),
      avgLatency: availabilityRow?.avgLatency ?? String(row.avgLatency ?? '—')
    }
  })
  const providers = (providerUsage.items as Array<Record<string, unknown>>).map((row) => {
    const label = String(row.provider ?? row.key ?? '')
    const availabilityRow = availability.providers.find((item) => item.provider === label)
    return {
      name: label,
      requestsText: String(row.requests ?? '0'),
      percent: percentOfDistribution(providerUsage.distribution, label),
      costText: String(row.cost ?? '$0.00'),
      successRate: availabilityRow?.successRate ?? String(row.successRate ?? '—'),
      avgLatency: availabilityRow?.avgLatency ?? String(row.avgLatency ?? '—')
    }
  })
  const gateways = (clientUsage.items as Array<Record<string, unknown>>).map((row) => ({
    name: String(row.name ?? row.key ?? ''),
    requestsText: String(row.requests ?? '0'),
    percent: percentOfDistribution(clientUsage.distribution, String(row.name ?? '')),
    tokensText: compactText(parseNumeric(String(row.inputRaw ?? '0')) + parseNumeric(String(row.outputRaw ?? '0'))),
    costText: String(row.cost ?? '$0.00')
  }))
  return {
    range: { start: range.start, end: range.end, days: range.days },
    metricKeys: { requests: ['请求量'], tokens: ['Token'], cost: ['费用'], latency: ['延迟 (ms)'] },
    stats: {
      requests: countText(total.requests),
      activeGateways: activeGateways.size,
      tokens: compactText(total.totalTokens),
      inputTokensText: compactText(total.inputTokens),
      outputTokensText: compactText(total.outputTokens),
      successRate: successRate.toFixed(1),
      failures: countText(total.failures),
      errorRate: (total.requests === 0 ? 0 : (total.failures / total.requests) * 100).toFixed(2),
      avgLatency: Math.round(currLatency),
      upstreamLatencyText: availability.summary?.avgUpstreamText ?? avgUpstreamOf(total),
      failoverRateText: availability.summary?.failoverRateText ?? failoverRateOf(total),
      avgDailyRequests: countText(total.requests / Math.max(1, range.days)),
      cost: moneyText(total.cost),
      avgCost: `$${(total.cost / Math.max(1, total.requests)).toFixed(4)}`,
      deltas: {
        requests: deltaOf(requestsDelta, '%', requestsDelta >= 0 ? 'positive' : 'negative'),
        successRate: deltaOf(successDelta, 'pp', successDelta >= 0 ? 'positive' : 'negative'),
        avgLatency: deltaOf(latencyDelta, '%', latencyDelta <= 0 ? 'positive' : 'negative'),
        cost: deltaOf(costDelta, '%', costDelta <= 0 ? 'positive' : 'negative')
      }
    },
    trend,
    trendSummary: {
      requests: trendSummaryOf('请求量', '区间合计', requestValues, dates, countText, ' 次'),
      tokens: trendSummaryOf('Token 用量', '区间合计', tokenValues, dates, compactText, ''),
      cost: trendSummaryOf('计费金额', '区间合计', costValues, dates, moneyText, ''),
      latency: trendSummaryOf('平均延迟', '区间均值', latencyValues, dates, (value) => `${Math.round(value)}ms`, '')
    },
    models,
    providers,
    gateways
  }
}
