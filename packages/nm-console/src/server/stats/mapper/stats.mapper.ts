import type {
  AvailabilityQualityRow,
  AvailabilityResult,
  ClientUsageRow,
  DashboardData,
  DashboardDeltaVo,
  DashboardTrendSummaryVo,
  ModelUsageRow,
  ProviderUsageRow,
  SessionUsageResult,
  SessionUsageRowVo,
  SessionUsageSeed,
  UsageDisplayRow,
  UsageResult
} from '../domain/vo/stats.vo.js'
import type { MockStore } from '../../mock/store.js'

function dashboardRange(query: Record<string, unknown>): { start: string; end: string; days: number } {
  const startRaw = typeof query.start === 'string' ? query.start.slice(0, 10) : ''
  const endRaw = typeof query.end === 'string' ? query.end.slice(0, 10) : ''
  const startMs = Date.parse(`${startRaw}T00:00:00Z`)
  const endMs = Date.parse(`${endRaw}T00:00:00Z`)
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
    return { start: '2026-12-24', end: '2026-12-30', days: 7 }
  }
  const days = Math.min(90, Math.max(1, Math.round((endMs - startMs) / 86400000) + 1))
  return { start: startRaw, end: endRaw, days }
}

function deltaOf(value: number, unit: '%' | 'pp', tone: DashboardDeltaVo['tone']): DashboardDeltaVo {
  const upward = value >= 0
  const sign = upward ? '+' : ''
  return {
    text: `${upward ? '↑' : '↓'} ${sign}${value.toFixed(1)}${unit}`,
    direction: upward ? 'up' : 'down',
    tone
  }
}

function dashboardDeltas(days: number): DashboardData['stats']['deltas'] {
  const offset = days - 7
  const requests = 8.2 + offset * 0.35
  const successRate = 0.3 + offset * 0.03
  const avgLatency = -4.1 - offset * 0.25
  const cost = 6.5 + offset * 0.4
  return {
    requests: deltaOf(requests, '%', requests >= 0 ? 'positive' : 'negative'),
    successRate: deltaOf(successRate, 'pp', successRate >= 0 ? 'positive' : 'negative'),
    avgLatency: deltaOf(avgLatency, '%', avgLatency <= 0 ? 'positive' : 'negative'),
    cost: deltaOf(cost, '%', 'neutral')
  }
}

export function readDashboard(store: MockStore, query: Record<string, unknown> = {}): DashboardData {
  const range = dashboardRange(query)
  const modelUsage = readModelUsage(store, query)
  const providerUsage = readProviderUsage(store, query)
  const clientUsage = readClientUsage(store, query)
  const availability = readAvailability(store, query)
  const availabilitySummary = availability.summary

  const requestsRaw =
    modelUsage.items.reduce((sum, row) => sum + parseNumericText(row.requests), 0) ||
    parseNumericText(availabilitySummary?.requestsText ?? '') ||
    1
  const failures = parseNumericText(availabilitySummary?.errorCountText ?? '0')
  const successRate = Math.max(0, 100 - (failures / requestsRaw) * 100)
  const errorRate = (failures / requestsRaw) * 100
  const avgLatency = Math.round(parseNumericText(availabilitySummary?.avgLatencyText ?? ''))
  const totalInputTokens = modelUsage.items.reduce((sum, row) => sum + parseNumericText(row.inputRaw), 0)
  const totalOutputTokens = modelUsage.items.reduce((sum, row) => sum + parseNumericText(row.outputRaw), 0)
  const totalTokens = totalInputTokens + totalOutputTokens
  const totalCost = modelUsage.items.reduce((sum, row) => sum + parseNumericText(row.cost), 0)
  const avgCost = totalCost / requestsRaw

  const dates = datesOf(query)
  const pattern = [0.86, 0.95, 1.05, 1.0, 0.92, 1.12, 1.1]
  const rawWeights = dates.map((_, index) => (pattern[index % pattern.length] ?? 1) * (1 + 0.035 * Math.sin(index * 1.3 + range.days)))
  const weightSum = rawWeights.reduce((sum, value) => sum + value, 0) || 1
  const weights = rawWeights.map((value) => value / weightSum)

  const requestValues = weights.map((weight) => Math.max(0, Math.round(requestsRaw * weight)))
  const requestDiff = requestsRaw - requestValues.reduce((sum, value) => sum + value, 0)
  if (requestValues.length > 0) requestValues[requestValues.length - 1] = Math.max(0, (requestValues[requestValues.length - 1] ?? 0) + requestDiff)

  const tokenValues = weights.map((weight) => Math.max(0, Math.round(totalTokens * weight)))
  const tokenDiff = totalTokens - tokenValues.reduce((sum, value) => sum + value, 0)
  if (tokenValues.length > 0) tokenValues[tokenValues.length - 1] = Math.max(0, (tokenValues[tokenValues.length - 1] ?? 0) + tokenDiff)

  const costValues = weights.map((weight) => Math.round(totalCost * weight * 100) / 100)
  const costDiff = Math.round((totalCost - costValues.reduce((sum, value) => sum + value, 0)) * 100) / 100
  if (costValues.length > 0) costValues[costValues.length - 1] = Math.max(0, Math.round(((costValues[costValues.length - 1] ?? 0) + costDiff) * 100) / 100)

  const latencyValues = dates.map((_, index) => {
    const ratio = 0.96 + ((index * 7 + range.days) % 5) * 0.025
    return Math.max(1, Math.round(avgLatency * ratio))
  })

  const trend = dates.map((date, index) => {
    const requests = requestValues[index] ?? 0
    const tokens = tokenValues[index] ?? 0
    const cost = costValues[index] ?? 0
    const latency = latencyValues[index] ?? avgLatency
    return {
      t: date,
      requests,
      tokens,
      cost,
      latency,
      请求量: requests,
      Token: tokens,
      费用: cost,
      '延迟 (ms)': latency
    }
  })

  const peakIndex = (values: number[]): number => {
    let best = 0
    for (let index = 1; index < values.length; index += 1) {
      if ((values[index] ?? 0) > (values[best] ?? 0)) best = index
    }
    return best
  }
  const lowOf = (values: number[]): number => (values.length === 0 ? 0 : Math.min(...values))
  const peakDate = (index: number): string => dates[index] ?? '—'
  const requestPeak = peakIndex(requestValues)
  const tokenPeak = peakIndex(tokenValues)
  const costPeak = peakIndex(costValues)
  const latencyPeak = peakIndex(latencyValues)
  const trendSummary: DashboardData['trendSummary'] = {
    requests: {
      title: '请求量',
      totalLabel: '区间合计',
      total: countText(requestsRaw),
      avg: `${countText(requestsRaw / Math.max(1, range.days))} 次/天`,
      peak: `${countText(Math.max(...requestValues, 0))} 次`,
      peakDate: peakDate(requestPeak),
      low: `${countText(lowOf(requestValues))} 次`
    },
    tokens: {
      title: 'Token 用量',
      totalLabel: '区间合计',
      total: compactText(totalTokens),
      avg: `${compactText(totalTokens / Math.max(1, range.days))}/天`,
      peak: compactText(Math.max(...tokenValues, 0)),
      peakDate: peakDate(tokenPeak),
      low: compactText(lowOf(tokenValues))
    },
    cost: {
      title: '计费金额',
      totalLabel: '区间合计',
      total: moneyText(totalCost),
      avg: `${moneyText(totalCost / Math.max(1, range.days))}/天`,
      peak: moneyText(Math.max(...costValues, 0)),
      peakDate: peakDate(costPeak),
      low: moneyText(lowOf(costValues))
    },
    latency: {
      title: '平均延迟',
      totalLabel: '区间均值',
      total: `${avgLatency}ms`,
      avg: `${Math.round(latencyValues.reduce((sum, value) => sum + value, 0) / Math.max(1, latencyValues.length))}ms/天`,
      peak: `${Math.max(...latencyValues, 0)}ms`,
      peakDate: peakDate(latencyPeak),
      low: `${lowOf(latencyValues)}ms`
    }
  }

  const percentOf = (distribution: Array<{ label: string; percent: number }> | undefined, label: string): number =>
    distribution?.find((item) => item.label === label)?.percent ?? 0

  const models = modelUsage.items
    .map((row) => {
      const availabilityRow = availability.compare.find((item) => item.model === row.model)
      const tokens = parseNumericText(row.inputRaw) + parseNumericText(row.outputRaw)
      return {
        name: row.model,
        requestsText: row.requests,
        percent: percentOf(modelUsage.distribution, row.model),
        tokensText: compactText(tokens),
        costText: row.cost,
        successRate: availabilityRow?.successRate ?? row.successRate,
        avgLatency: availabilityRow?.avgLatency ?? row.avgLatency
      }
    })
    .sort((a, b) => parseNumericText(b.requestsText) - parseNumericText(a.requestsText))

  const providers = providerUsage.items
    .map((row) => {
      const availabilityRow = availability.providers.find((item) => item.provider === row.provider)
      return {
        name: row.provider,
        requestsText: row.requests,
        percent: percentOf(providerUsage.distribution, row.provider),
        costText: row.cost,
        successRate: availabilityRow?.successRate ?? row.successRate,
        avgLatency: availabilityRow?.avgLatency ?? row.avgLatency
      }
    })
    .sort((a, b) => parseNumericText(b.requestsText) - parseNumericText(a.requestsText))

  const gateways = clientUsage.items
    .map((row) => {
      const tokens = parseNumericText(row.inputRaw) + parseNumericText(row.outputRaw)
      return {
        name: row.name,
        requestsText: row.requests,
        percent: Math.round((parseNumericText(row.requests) / requestsRaw) * 1000) / 10,
        tokensText: compactText(tokens),
        costText: row.cost
      }
    })
    .sort((a, b) => parseNumericText(b.requestsText) - parseNumericText(a.requestsText))

  return {
    range,
    metricKeys: {
      requests: ['请求量'],
      tokens: ['Token'],
      cost: ['费用'],
      latency: ['延迟 (ms)']
    },
    stats: {
      requests: countText(requestsRaw),
      activeGateways: clientUsage.items.length,
      tokens: compactText(totalTokens),
      inputTokensText: compactText(totalInputTokens),
      outputTokensText: compactText(totalOutputTokens),
      successRate: successRate.toFixed(1),
      failures: countText(failures),
      errorRate: errorRate.toFixed(2),
      avgLatency,
      upstreamLatencyText: availabilitySummary?.avgUpstreamText ?? '—',
      failoverRateText: availabilitySummary?.failoverRateText ?? '—',
      avgDailyRequests: countText(requestsRaw / Math.max(1, range.days)),
      cost: moneyText(totalCost),
      avgCost: `$${avgCost.toFixed(4)}`,
      deltas: dashboardDeltas(range.days)
    },
    trend,
    trendSummary,
    models,
    providers,
    gateways
  }
}


function parseNumericText(text: string): number {
  const parsed = Number(text.replace(/[^0-9.-]/g, ''))
  return Number.isFinite(parsed) ? parsed : 0
}

function countText(value: number): string {
  return Math.round(value).toLocaleString('en-US')
}

function compactText(value: number): string {
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return String(Math.round(value))
}

function moneyText(value: number): string {
  return `$${value.toFixed(2)}`
}

function rangeDaysOf(query: Record<string, unknown>): number {
  const start = typeof query.start === 'string' ? query.start.slice(0, 10) : ''
  const end = typeof query.end === 'string' ? query.end.slice(0, 10) : ''
  if (start === '' || end === '') return 7
  const startMs = Date.parse(`${start}T00:00:00Z`)
  const endMs = Date.parse(`${end}T00:00:00Z`)
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return 7
  return Math.min(90, Math.max(1, Math.round((endMs - startMs) / 86400000) + 1))
}

function datesOf(query: Record<string, unknown>): string[] {
  const start = typeof query.start === 'string' ? query.start.slice(0, 10) : ''
  const end = typeof query.end === 'string' ? query.end.slice(0, 10) : ''
  let startMs = Date.parse(`${start}T00:00:00Z`)
  let endMs = Date.parse(`${end}T00:00:00Z`)
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
    endMs = Date.parse('2026-12-30T00:00:00Z')
    startMs = endMs - 6 * 86400000
  }
  const count = Math.min(60, Math.round((endMs - startMs) / 86400000) + 1)
  const dates: string[] = []
  for (let index = 0; index < count; index += 1) {
    const ms = count === 1 ? endMs : startMs + index * Math.round((endMs - startMs) / Math.max(1, count - 1))
    dates.push(new Date(ms).toISOString().slice(5, 10))
  }
  return dates
}

function scaleUsage<T extends UsageDisplayRow>(
  base: UsageResult<T>,
  query: Record<string, unknown>,
  labelOf: (row: T) => string
): UsageResult<T> {
  const days = rangeDaysOf(query)
  const factor = days / 7
  const items = base.items.map((row) => {
    const requests = parseNumericText(row.requests) * factor
    const inputRaw = parseNumericText(row.inputRaw) * factor
    const outputRaw = parseNumericText(row.outputRaw) * factor
    const standard = parseNumericText(row.standard) * factor
    const billed = parseNumericText(row.billed) * factor
    const cost = parseNumericText(row.cost) * factor
    return {
      ...row,
      requests: countText(requests),
      inputRaw: countText(inputRaw),
      inputCompact: compactText(inputRaw),
      outputRaw: countText(outputRaw),
      outputCompact: compactText(outputRaw),
      standard: moneyText(standard),
      billed: moneyText(billed),
      cost: moneyText(cost),
      avgBilled: `$${(billed / Math.max(1, requests)).toFixed(4)}`
    }
  })
  const sum = (pick: (row: T) => string): number =>
    items.reduce((acc, row) => acc + parseNumericText(pick(row)), 0)
  const requestsTotal = sum((row) => row.requests)
  const inputTotal = sum((row) => row.inputRaw)
  const outputTotal = sum((row) => row.outputRaw)
  const totalTokens = inputTotal + outputTotal
  const totalCost = sum((row) => row.cost)
  const distribution = items.map((row) => {
    const requests = parseNumericText(row.requests)
    const tokens = parseNumericText(row.inputRaw) + parseNumericText(row.outputRaw)
    const cost = parseNumericText(row.cost)
    const label = labelOf(row)
    return {
      key: row.key,
      label,
      model: label,
      requests,
      tokens,
      cost: Math.round(cost * 100) / 100,
      percent: requestsTotal === 0 ? 0 : Math.round((requests / requestsTotal) * 1000) / 10
    }
  })
  const dates = datesOf(query)
  const pattern = [0.86, 0.95, 1.05, 1.0, 0.92, 1.12, 1.1]
  const rawWeights = dates.map((_, index) => pattern[index % pattern.length] ?? 1)
  const weightSum = rawWeights.reduce((acc, value) => acc + value, 0) || 1
  const trend = dates.map((date, index) => {
    const weight = (rawWeights[index] ?? 1) / weightSum
    return {
      date,
      requests: Math.round(requestsTotal * weight),
      tokens: Math.round(totalTokens * weight),
      cost: Math.round(totalCost * weight * 100) / 100
    }
  })
  const seriesRows = items.map((row) => ({
    label: labelOf(row),
    requests: parseNumericText(row.requests),
    tokens: parseNumericText(row.inputRaw) + parseNumericText(row.outputRaw),
    cost: parseNumericText(row.cost)
  }))
  const trendSeriesData: Record<string, Array<Record<string, string | number>>> = {}
  for (const metric of ['requests', 'tokens', 'cost'] as const) {
    trendSeriesData[metric] = dates.map((date, index) => {
      const weight = (rawWeights[index] ?? 1) / weightSum
      const row: Record<string, string | number> = { date }
      for (const series of seriesRows) {
        const raw = series[metric] * weight
        row[series.label] = metric === 'cost' ? Math.round(raw * 100) / 100 : Math.round(raw)
      }
      return row
    })
  }
  return {
    items,
    total: items.length,
    summary: {
      standard: moneyText(sum((row) => row.standard)),
      billed: moneyText(sum((row) => row.billed)),
      cost: moneyText(totalCost),
      requestsText: countText(requestsTotal),
      inputTokensText: compactText(inputTotal),
      outputTokensText: compactText(outputTotal),
      tokensText: compactText(totalTokens),
      cacheHitText: items[0]?.cacheHit ?? '—',
      successRateText: items[0]?.successRate ?? '—',
      avgLatencyText: items[0]?.avgLatency ?? '—',
      ttftText: items[0]?.ttft ?? '—',
      failoverRateText: items[0]?.failoverRate ?? '—',
      providerCount: items.length,
      entityCount: items.length
    },
    trend,
    trendKeys: { requests: ['requests'], tokens: ['tokens'], cost: ['cost'] },
    trendSeries: { keys: seriesRows.map((series) => series.label), data: trendSeriesData },
    distribution
  }
}

export function readModelUsage(store: MockStore, query: Record<string, unknown> = {}): UsageResult<ModelUsageRow> {
  return scaleUsage(store.state.modelUsage, query, (row) => row.model)
}
export function readProviderUsage(store: MockStore, query: Record<string, unknown> = {}): UsageResult<ProviderUsageRow> {
  return scaleUsage(store.state.providerUsage, query, (row) => row.provider)
}

export function readClientUsage(store: MockStore, query: Record<string, unknown> = {}): UsageResult<ClientUsageRow> {
  return scaleUsage(store.state.clientUsage, query, (row) => row.name)
}


export function readAvailability(store: MockStore, query: Record<string, unknown> = {}): AvailabilityResult {
  const base = store.state.availability
  const days = rangeDaysOf(query)
  const factor = days / 7
  const providers = base.providers.map((row) => ({
    ...row,
    requests: countText(parseNumericText(row.requests) * factor),
    errors: countText(parseNumericText(row.errors) * factor),
    standard: moneyText(parseNumericText(row.standard) * factor),
    billed: moneyText(parseNumericText(row.billed) * factor),
    cost: moneyText(parseNumericText(row.cost) * factor)
  }))
  const compare = base.compare.map((row) => {
    const [modelKey = row.key, providerKey = ''] = row.key.split('@')
    return {
      ...row,
      requests: countText(parseNumericText(row.requests) * factor),
      standard: moneyText(parseNumericText(row.standard) * factor),
      billed: moneyText(parseNumericText(row.billed) * factor),
      cost: moneyText(parseNumericText(row.cost) * factor),
      modelKey,
      providerKey
    }
  })
  const totalRequests = providers.reduce((acc, row) => acc + parseNumericText(row.requests), 0)
  const totalErrors = providers.reduce((acc, row) => acc + parseNumericText(row.errors), 0)
  const weighted = (pick: (row: AvailabilityQualityRow) => string): number =>
    totalRequests === 0
      ? 0
      : providers.reduce((acc, row) => acc + parseNumericText(pick(row)) * parseNumericText(row.requests), 0) / totalRequests
  const successRate = providers.length === 0
    ? 0
    : providers.reduce((acc, row) => acc + parseNumericText(row.successRate) * parseNumericText(row.requests), 0) / Math.max(1, totalRequests)
  const failoverRate = weighted((row) => row.failoverRate)
  const avgAttempts = weighted((row) => row.avgAttempts)
  return {
    providers,
    compare,
    errors: base.errors,
    summary: {
      requestsText: countText(totalRequests),
      errorCountText: countText(totalErrors),
      successRateText: `${successRate.toFixed(1)}%`,
      avgLatencyText: `${Math.round(weighted((row) => row.avgLatency))}ms`,
      avgUpstreamText: `${Math.round(weighted((row) => row.avgUpstream))}ms`,
      failoverRateText: `${failoverRate.toFixed(1)}%`,
      avgAttemptsText: avgAttempts.toFixed(2),
      providerCount: providers.length,
      modelCount: compare.length
    }
  }
}

function durationTextOf(minutes: number): string {
  const rounded = Math.max(1, Math.round(minutes))
  const hours = Math.floor(rounded / 60)
  const mins = rounded % 60
  if (hours === 0) return `${mins} 分钟`
  return mins === 0 ? `${hours} 小时` : `${hours} 小时 ${mins} 分`
}

export function readSessionUsage(store: MockStore, query: Record<string, unknown> = {}): SessionUsageResult {
  const allSeeds: SessionUsageSeed[] = store.state.sessionUsage
  const agentFilter = typeof query.agent === 'string' && query.agent !== '' ? query.agent : 'all'
  const modelFilter = typeof query.model === 'string' && query.model !== '' ? query.model : 'all'
  const gatewayFilter = typeof query.gateway === 'string' && query.gateway !== '' ? query.gateway : 'all'
  const providerFilter = typeof query.provider === 'string' && query.provider !== '' ? query.provider : 'all'
  const routeFilter = typeof query.route === 'string' && query.route !== '' ? query.route : 'all'
  const days = rangeDaysOf(query)
  const factor = days / 7
  const filtered = allSeeds.filter((seed) => {
    if (agentFilter !== 'all' && seed.agent !== agentFilter) return false
    if (modelFilter !== 'all' && seed.modelKey !== modelFilter && seed.model !== modelFilter) return false
    if (gatewayFilter !== 'all' && seed.gatewayCode !== gatewayFilter) return false
    if (providerFilter !== 'all' && seed.providerCode !== providerFilter) return false
    if (routeFilter !== 'all' && seed.routeCode !== routeFilter) return false
    return true
  })

  const scaled = filtered.map((seed) => ({
    seed,
    requests: Math.round(seed.requests * factor),
    messages: Math.round(seed.messages * factor),
    inputTokens: Math.round(seed.inputTokens * factor),
    outputTokens: Math.round(seed.outputTokens * factor),
    costUsd: Math.round(seed.costUsd * factor * 100) / 100
  }))

  const items: SessionUsageRowVo[] = scaled.map((entry) => ({
    id: entry.seed.id,
    title: entry.seed.title,
    agent: entry.seed.agent,
    model: entry.seed.model,
    modelKey: entry.seed.modelKey,
    project: entry.seed.project,
    gatewayCode: entry.seed.gatewayCode,
    gatewayName: entry.seed.gatewayName,
    providerCode: entry.seed.providerCode,
    providerName: entry.seed.providerName,
    routeCode: entry.seed.routeCode,
    routeName: entry.seed.routeName,
    requestsText: countText(entry.requests),
    messagesText: countText(entry.messages),
    inputTokensText: compactText(entry.inputTokens),
    outputTokensText: compactText(entry.outputTokens),
    totalTokensText: compactText(entry.inputTokens + entry.outputTokens),
    cacheHitRate: entry.seed.cacheHitRate,
    costText: moneyText(entry.costUsd),
    durationText: durationTextOf(entry.seed.durationMinutes),
    status: entry.seed.status,
    updatedAt: entry.seed.updatedAt
  }))

  const totalRequests = scaled.reduce((acc, entry) => acc + entry.requests, 0)
  const totalTokens = scaled.reduce((acc, entry) => acc + entry.inputTokens + entry.outputTokens, 0)
  const totalCost = scaled.reduce((acc, entry) => acc + entry.costUsd, 0)
  const cacheWeighted =
    totalTokens === 0
      ? 0
      : scaled.reduce(
          (acc, entry) =>
            acc + parseNumericText(entry.seed.cacheHitRate) * (entry.inputTokens + entry.outputTokens),
          0
        ) / totalTokens
  const avgDurationMinutes =
    filtered.length === 0
      ? 0
      : filtered.reduce((acc, seed) => acc + seed.durationMinutes, 0) / filtered.length
  const projectCount = new Set(filtered.map((seed) => seed.project)).size

  const dates = datesOf(query)
  const pattern = [0.82, 0.94, 1.06, 1.0, 0.9, 1.14, 1.08]
  const rawWeights = dates.map((_, index) => pattern[index % pattern.length] ?? 1)
  const weightSum = rawWeights.reduce((acc, value) => acc + value, 0) || 1
  const trend = dates.map((date, index) => {
    const weight = (rawWeights[index] ?? 1) / weightSum
    return {
      date,
      tokens: Math.round(totalTokens * weight),
      requests: Math.round(totalRequests * weight),
      cost: Math.round(totalCost * weight * 100) / 100,
      sessions: Math.max(1, Math.round((filtered.length * weight)))
    }
  })

  const groupBy = (keyOf: (seed: SessionUsageSeed) => string) => {
    const groups = new Map<string, { tokens: number; requests: number; cost: number; sessions: number }>()
    for (const entry of scaled) {
      const key = keyOf(entry.seed)
      const prev = groups.get(key) ?? { tokens: 0, requests: 0, cost: 0, sessions: 0 }
      prev.tokens += entry.inputTokens + entry.outputTokens
      prev.requests += entry.requests
      prev.cost += entry.costUsd
      prev.sessions += 1
      groups.set(key, prev)
    }
    return groups
  }

  const modelGroups = [...groupBy((seed) => seed.model).entries()]
    .map(([label, value]) => ({ label, ...value, cost: Math.round(value.cost * 100) / 100 }))
    .sort((a, b) => b.tokens - a.tokens)
  const modelDistribution = modelGroups.map((group) => ({
    label: group.label,
    tokens: group.tokens,
    requests: group.requests,
    cost: group.cost,
    percent: totalTokens === 0 ? 0 : Math.round((group.tokens / totalTokens) * 1000) / 10
  }))

  const agentGroups = [...groupBy((seed) => seed.agent).entries()]
    .map(([label, value]) => ({ label, ...value, cost: Math.round(value.cost * 100) / 100 }))
    .sort((a, b) => b.sessions - a.sessions)
  const agentDistribution = agentGroups.map((group) => ({
    label: group.label,
    sessions: group.sessions,
    tokens: group.tokens,
    cost: group.cost,
    percent: filtered.length === 0 ? 0 : Math.round((group.sessions / filtered.length) * 1000) / 10
  }))

  const projectGroups = [...groupBy((seed) => seed.project).entries()]
    .map(([label, value]) => ({ label, ...value, cost: Math.round(value.cost * 100) / 100 }))
    .sort((a, b) => b.tokens - a.tokens)
  const projectDistribution = projectGroups.map((group) => ({
    label: group.label,
    tokens: group.tokens,
    cost: group.cost,
    sessions: group.sessions,
    percent: totalTokens === 0 ? 0 : Math.round((group.tokens / totalTokens) * 1000) / 10
  }))

  const baseTools = [
    { label: 'exec', calls: 20 },
    { label: 'terminal_execute', calls: 5 },
    { label: 'get_environment', calls: 1 }
  ]
  const toolScaled = baseTools.map((tool) => ({ ...tool, calls: Math.max(1, Math.round(tool.calls * factor)) }))
  const totalToolCalls = toolScaled.reduce((acc, tool) => acc + tool.calls, 0) || 1
  const toolUsage = toolScaled.map((tool) => ({
    label: tool.label,
    calls: tool.calls,
    percent: Math.round((tool.calls / totalToolCalls) * 1000) / 10
  }))

  const agentOptions = [
    { value: 'all', label: '全部 Agent' },
    ...[...new Set(allSeeds.map((seed) => seed.agent))].map((agent) => ({ value: agent, label: agent }))
  ]
  const modelOptions = [
    { value: 'all', label: '全部模型' },
    ...[...new Map(allSeeds.map((seed) => [seed.modelKey, seed.model])).entries()].map(([value, label]) => ({
      value,
      label
    }))
  ]
  const gateways = [
    { value: 'all', label: '全部网关' },
    ...[...new Map(allSeeds.map((seed) => [seed.gatewayCode, seed.gatewayName])).entries()].map(([value, label]) => ({
      value,
      label: `${label}（${value}）`
    }))
  ]
  const providers = [
    { value: 'all', label: '全部供应商' },
    ...[...new Map(allSeeds.map((seed) => [seed.providerCode, seed.providerName])).entries()].map(([value, label]) => ({
      value,
      label
    }))
  ]
  const routes = [
    { value: 'all', label: '全部路由' },
    ...[...new Map(allSeeds.map((seed) => [seed.routeCode, seed.routeName])).entries()].map(([value, label]) => ({
      value,
      label: `${label}（${value}）`
    }))
  ]

  return {
    items,
    total: items.length,
    summary: {
      sessionsText: countText(filtered.length),
      tokensText: compactText(totalTokens),
      costText: moneyText(totalCost),
      cacheHitRateText: `${cacheWeighted.toFixed(1)}%`,
      avgDurationText: durationTextOf(avgDurationMinutes),
      projectCountText: countText(projectCount)
    },
    trend,
    trendKeys: {
      tokens: ['tokens'],
      requests: ['requests'],
      cost: ['cost'],
      sessions: ['sessions']
    },
    modelDistribution,
    agentDistribution,
    projectDistribution,
    toolUsage,
    agentOptions,
    modelOptions,
    gateways,
    providers,
    routes
  }
}
