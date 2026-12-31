import type {
  RouteGroupHealth,
  RouteLiveBucketVo,
  RouteLiveEventVo,
  RouteLiveModelRuleVo,
  RouteLiveRouteVo,
  RouteLiveStreamRangeVo,
  RouteMonitorLiveResult,
  RouteMonitorRouteRowVo
} from '../route/domain/vo/route-group.vo.js'
import { getRouteMonitor } from './route-groups.mock.js'
import type { MockStore } from './store.js'

const GATEWAYS = ['移动 App 网关', 'Web 门户网关', 'Agent 机器人网关']
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

function parseNumber(text: string, fallback = 0): number {
  const value = Number.parseFloat(text.replace(/[^0-9.-]/g, ''))
  return Number.isFinite(value) ? value : fallback
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function formatTime(ms: number): string {
  const date = new Date(ms)
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
}

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function decisionRulesFor(
  strategy: string,
  strategyLabel: string,
  primaryRoute: string,
  fallbackRoute: string,
  models: RouteLiveModelRuleVo[]
): string[] {
  const modelText =
    models.map((model) => `${model.modelName}（${model.priority} · ${model.weight}%）`).join('、') || '主成员'
  switch (strategy) {
    case 'PRIORITY':
      return [
        `优先级调度：优先使用主路由${primaryRoute ? `（${primaryRoute}）` : ''}执行请求`,
        `失败降级：主路由不可用或超时时，按优先级降级到备用路由${fallbackRoute ? `（${fallbackRoute}）` : ''}`,
        '健康过滤：仅将请求转发到状态为启用的模型成员',
        `成员顺序：${modelText}`
      ]
    case 'FAILOVER':
      return [
        `故障切换：主路由不可用或上游超时时自动切换至备用路由${fallbackRoute ? `（${fallbackRoute}）` : ''}`,
        '切换条件：上游超时、连接失败或返回 5xx 响应',
        '健康过滤：仅选择状态为启用的模型成员参与调度',
        `成员顺序：${modelText}`
      ]
    case 'WEIGHTED':
    case 'BALANCED':
      return [
        `${strategyLabel}分流：${models.map((model) => `${model.modelName} ${model.weight}%`).join(' / ') || '按成员权重分配流量'}`,
        '健康过滤：成员异常时将其流量按权重重新分配给其他可用成员',
        `成员顺序：${modelText}`
      ]
    case 'CHEAPEST':
      return [
        '成本优先：按模型计费单价从低到高选择可用成员',
        '可用性过滤：失败率过高或已停用的成员不参与调度',
        `候选成员：${modelText}`
      ]
    case 'FASTEST':
      return [
        '最快响应：按模型 P95 延迟从低到高选择可用成员',
        '健康过滤：仅选择状态为启用的模型成员',
        `候选成员：${modelText}`
      ]
    default:
      return [
        `固定路由：始终选择主成员 ${models[0]?.modelName ?? '—'}`,
        '健康过滤：主成员不可用时按优先级回退到下一个可用成员',
        `成员顺序：${modelText}`
      ]
  }
}

function makeEvent(input: {
  id: string
  time: string
  row: RouteMonitorRouteRowVo
  live: RouteLiveRouteVo
  modelName: string
  providerName: string
  outcome: RouteLiveEventVo['outcome']
  httpStatus: number
  latencyMs: number
  gatewayEntrance: string
  seed: number
}): RouteLiveEventVo {
  const { id, time, row, live, modelName, providerName, outcome, httpStatus, latencyMs, gatewayEntrance, seed } = input
  const failed = outcome === 'failed'
  const fallback = outcome === 'fallback'
  const outcomeLabel = failed ? '失败' : fallback ? 'Failover' : '成功'
  const fallbackLabel = failed ? '全部成员失败' : fallback ? '主成员超时 → 备用接管' : '未切换'
  const summary = failed
    ? `${row.name} 上游限流，当前无可用备用成员`
    : fallback
      ? `主成员超时，自动切换至 ${providerName} ${modelName} 返回 200`
      : `${providerName} ${modelName} 返回 200`
  const ruleName = failed ? '无可用成员' : fallback ? '故障切换' : `${live.strategyLabel}策略`
  const ruleSummary = failed
    ? `按${live.strategyLabel}规则未找到可用成员`
    : fallback
      ? `主成员超时 → 按${live.strategyLabel}规则切换备用成员 ${modelName}`
      : `按${live.strategyLabel}规则命中 ${modelName}`
  const ruleDetail = failed
    ? `${live.strategySummary}；所有成员均不可用或已被健康过滤剔除，返回 HTTP ${httpStatus}。`
    : fallback
      ? `切换条件：上游超时、连接失败或 5xx 响应；切换目标：${providerName} ${modelName}。`
      : `${live.strategySummary}；${live.decisionRules[0] ?? ''}`
  const ttftMs = failed ? 0 : Math.max(40, Math.round(latencyMs * (0.28 + (seed % 9) / 100)))
  return {
    id,
    time,
    routeCode: row.code,
    routeName: row.name,
    routeGroupCode: row.routeGroupCode,
    routeGroupName: row.routeGroupName,
    gatewayEntrance,
    modelName,
    providerName,
    outcome,
    outcomeLabel,
    httpStatus,
    latencyMs,
    latencyText: `${latencyMs}ms`,
    ttftText: failed ? '—' : `${ttftMs}ms`,
    fallbackLabel,
    summary,
    ruleCode: live.strategy,
    ruleName,
    ruleSummary,
    ruleDetail,
    steps: [
      `鉴权通过 · 入口网关 ${gatewayEntrance}`,
      `命中路由组 ${row.routeGroupName} · 策略 ${live.strategyLabel}`,
      ruleSummary,
      `上游 ${providerName} · ${modelName} 返回 HTTP ${httpStatus}`
    ]
  }
}

/**
 * Real-time route dashboard snapshot.
 *
 * Derived from the deterministic route monitor data plus a time-seeded wave so
 * each poll (every few seconds) shows smooth live values without persisting
 * any state.
 */
export function getRouteMonitorLive(store: MockStore, query: Record<string, unknown> = {}): RouteMonitorLiveResult {
  const monitor = getRouteMonitor(store, {})
  const nowMs = Date.now()
  const second = Math.floor(nowMs / 1000)
  const rows = monitor.routes

  const liveBase = rows.map((row, index) => {
    const daily = parseNumber(row.requestsText)
    const baseRpm = Math.max(4, Math.round(daily / 12))
    const wave = 1 + 0.14 * Math.sin(second / 5 + index * 1.3) + 0.06 * Math.sin(second / 2.1 + index * 0.7)
    const rpm = Math.max(1, Math.round(baseRpm * wave))
    const baseSuccess = parseNumber(row.successRateText, 98)
    const successRate = clamp(baseSuccess + 0.45 * Math.sin(second / 7 + index * 1.1), 80, 100)
    const avgBase = parseNumber(row.avgLatencyText, 400)
    const p95Base = parseNumber(row.p95LatencyText, 800)
    const avgLatency = Math.round(avgBase * (1 + 0.07 * Math.sin(second / 4 + index)))
    const p95Latency = Math.round(p95Base * (1 + 0.08 * Math.sin(second / 5 + index * 0.8)))
    const failoverRate = parseNumber(row.failoverRateText, 0)
    const failoverCount = Math.max(0, Math.round((rpm * failoverRate * 1.4) / 100))
    const primaryModel = row.models[0]?.modelName ?? '—'
    const primaryProvider = row.models[0]?.providerName ?? '—'
    const group = store.state.routeGroups.find((item) => item.code === row.routeGroupCode)
    const models: RouteLiveModelRuleVo[] = row.models.map((model) => ({
      modelCode: model.modelCode,
      modelName: model.modelName,
      providerName: model.providerName,
      roleLabel: model.roleLabel,
      weight: model.weight,
      priority: model.priority,
      statusLabel: model.statusLabel
    }))
    const strategy = group?.strategy ?? 'FIXED'
    const strategyLabel = group?.strategyLabel ?? row.strategyLabel ?? '固定'
    const strategySummary = group?.strategySummary ?? `${strategyLabel} · ${strategy}`
    const decisionRules = decisionRulesFor(
      strategy,
      strategyLabel,
      group?.primaryRouteCode ?? '',
      group?.fallbackRouteCode ?? '',
      models
    )
    return {
      row,
      rpm,
      successRate,
      avgLatency,
      p95Latency,
      failoverCount,
      primaryModel,
      primaryProvider,
      health: row.health,
      models,
      strategy,
      strategyLabel,
      strategySummary,
      decisionRules
    }
  })

  const totalRpm = liveBase.reduce((sum, item) => sum + item.rpm, 0) || 1
  const weightedSuccess = liveBase.reduce((sum, item) => sum + item.successRate * item.rpm, 0) / totalRpm
  const weightedAvg = Math.round(liveBase.reduce((sum, item) => sum + item.avgLatency * item.rpm, 0) / totalRpm)
  const weightedP95 = Math.round(liveBase.reduce((sum, item) => sum + item.p95Latency * item.rpm, 0) / totalRpm)
  const failoverCount = liveBase.reduce((sum, item) => sum + item.failoverCount, 0)

  const bucketCount = 12
  const bucketSeconds = 5
  const perBucketBase = (totalRpm * bucketSeconds) / 60
  const buckets: RouteLiveBucketVo[] = []
  for (let index = 0; index < bucketCount; index += 1) {
    const offsetSeconds = (bucketCount - 1 - index) * bucketSeconds
    const sampleSecond = second - offsetSeconds
    const noise = 1 + 0.22 * Math.sin(sampleSecond / 3.2) + 0.1 * Math.sin(sampleSecond / 1.7 + 1.1)
    const requests = Math.max(0, Math.round(perBucketBase * noise))
    const errorRate = 1 - weightedSuccess / 100
    const errors = requests === 0 ? 0 : Math.max(0, Math.round(requests * errorRate + (index === 8 ? 1 : 0)))
    const latencyMs = Math.round(weightedAvg * (1 + 0.08 * Math.sin(sampleSecond / 3)))
    buckets.push({
      time: formatTime(nowMs - offsetSeconds * 1000),
      label: offsetSeconds === 0 ? '现在' : `-${offsetSeconds}s`,
      requests,
      errors,
      latencyMs
    })
  }
  const requests60s = buckets.reduce((sum, bucket) => sum + bucket.requests, 0)

  const liveRoutes: RouteLiveRouteVo[] = liveBase
    .map((item) => {
      const share = item.rpm / totalRpm
      return {
        code: item.row.code,
        name: item.row.name,
        routeGroupCode: item.row.routeGroupCode,
        routeGroupName: item.row.routeGroupName,
        strategy: item.strategy,
        strategyLabel: item.strategyLabel,
        strategySummary: item.strategySummary,
        decisionRules: item.decisionRules,
        health: item.health,
        healthLabel: item.row.healthLabel,
        healthSummary: item.row.healthSummary,
        rpm: item.rpm,
        requests60s: Math.round(requests60s * share),
        sharePercent: Math.round(share * 1000) / 10,
        successRateText: `${item.successRate.toFixed(1)}%`,
        avgLatencyText: `${item.avgLatency}ms`,
        p95LatencyText: `${item.p95Latency}ms`,
        primaryModel: item.primaryModel,
        primaryProvider: item.primaryProvider,
        failoverCount: item.failoverCount,
        spark: buckets.map((bucket) => Math.max(0, Math.round(bucket.requests * share))),
        models: item.models
      }
    })
    .sort((a, b) => b.rpm - a.rpm)

  // ── Live stream events ──
  const liveEvents: RouteLiveEventVo[] = []
  const tick = Math.floor(second / 2)
  if (rows.length > 0) {
    for (let index = 0; index < 12; index += 1) {
      const row = rows[(index + tick) % rows.length]!
      const live = liveRoutes.find((item) => item.code === row.code) ?? liveRoutes[0]!
      const models = row.models
      const seed = index + tick
      const failed = seed % 19 === 0
      const fallback = !failed && models.length > 1 && (seed % 7 === 0 || (row.health === 'degraded' && seed % 4 === 0))
      const outcome = failed ? 'failed' : fallback ? 'fallback' : 'success'
      const httpStatus = failed ? (seed % 2 === 0 ? 502 : 429) : 200
      const modelIndex = fallback ? Math.min(1, models.length - 1) : (index + tick * 3) % Math.max(1, models.length)
      const model = models[modelIndex] ?? null
      const jitter = 0.82 + ((index * 17 + tick * 7) % 30) / 100
      const latencyMs = failed
        ? 120 + ((index * 37 + tick * 13) % 180)
        : Math.round(parseNumber(live.avgLatencyText, 400) * (fallback ? 1.7 : jitter))
      liveEvents.push(
        makeEvent({
          id: `live-${second}-${index}`,
          time: formatTime(nowMs - index * 1700),
          row,
          live,
          modelName: model?.modelName ?? live.primaryModel,
          providerName: model?.providerName ?? live.primaryProvider,
          outcome,
          httpStatus,
          latencyMs,
          gatewayEntrance: GATEWAYS[(index + tick) % GATEWAYS.length]!,
          seed
        })
      )
    }
  }

  // ── Stream time-range buckets (实时 + 今天 / 昨天 / 近 5 天) ──
  const baseDaily = rows.reduce((sum, row) => sum + parseNumber(row.requestsText), 0) || 1000
  const streamRanges: RouteLiveStreamRangeVo[] = [
    { value: 'live', label: '实时', countText: '', live: true }
  ]
  const today = new Date(nowMs)
  for (let offset = 0; offset < 7; offset += 1) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset)
    const key = dateKey(day)
    const seed = [...key].reduce((sum, char) => sum + char.charCodeAt(0), 0)
    const volume = Math.round(baseDaily * (0.72 + (seed % 45) / 100) * 1.05)
    const countText = volume >= 1000 ? `${(volume / 1000).toFixed(1)}K` : `${volume}`
    const label =
      offset === 0
        ? '今天'
        : offset === 1
          ? '昨天'
          : `${day.getMonth() + 1}月${day.getDate()}日 周${WEEKDAYS[day.getDay()]}`
    streamRanges.push({ value: key, label, countText, live: false })
  }

  // ── Historical-day events (deterministic by selected date) ──
  const requestedRange = typeof query.streamRange === 'string' ? query.streamRange.trim() : 'live'
  const activeRange = streamRanges.some((item) => item.value === requestedRange) ? requestedRange : 'live'
  let events: RouteLiveEventVo[] = liveEvents
  if (activeRange !== 'live' && rows.length > 0) {
    const rangeSeed = [...activeRange].reduce((sum, char) => sum + char.charCodeAt(0), 0)
    const multiModelRow = rows.find((row) => row.models.length > 1)
    const dateEvents: RouteLiveEventVo[] = []
    for (let index = 0; index < 12; index += 1) {
      const fallbackSlot = index === 2 || index === 7
      const row =
        fallbackSlot && multiModelRow !== undefined
          ? multiModelRow
          : rows[(index + rangeSeed) % rows.length]!
      const live = liveRoutes.find((item) => item.code === row.code) ?? liveRoutes[0]!
      const models = row.models
      const seed = rangeSeed + index * 7
      const failed = index === 3
      const fallback = !failed && models.length > 1 && (fallbackSlot || index % 6 === 1)
      const outcome = failed ? 'failed' : fallback ? 'fallback' : 'success'
      const httpStatus = failed ? (seed % 2 === 0 ? 502 : 429) : 200
      const modelIndex = fallback ? Math.min(1, models.length - 1) : seed % Math.max(1, models.length)
      const model = models[modelIndex] ?? null
      const latencyMs = failed
        ? 140 + ((seed * 13 + index * 37) % 180)
        : Math.round(parseNumber(live.avgLatencyText, 400) * (0.84 + ((seed + index * 17) % 34) / 100) * (fallback ? 1.6 : 1))
      const hour = 17 - Math.floor(index / 3)
      const minute = 48 - (index % 3) * 17 - (index % 5) * 3
      const secondPart = (seed + index * 11) % 60
      const time = `${activeRange.slice(5)} ${pad2(hour)}:${pad2(Math.max(0, minute))}:${pad2(secondPart)}`
      dateEvents.push(
        makeEvent({
          id: `day-${activeRange}-${index}`,
          time,
          row,
          live,
          modelName: model?.modelName ?? live.primaryModel,
          providerName: model?.providerName ?? live.primaryProvider,
          outcome,
          httpStatus,
          latencyMs,
          gatewayEntrance: GATEWAYS[(index + rangeSeed) % GATEWAYS.length]!,
          seed
        })
      )
    }
    events = dateEvents
  }

  const health: RouteGroupHealth =
    weightedSuccess >= 95 ? 'healthy' : weightedSuccess >= 85 ? 'degraded' : 'down'
  const healthLabel = health === 'healthy' ? '健康' : health === 'degraded' ? '降级' : '异常'
  const errorRate = 100 - weightedSuccess

  return {
    generatedAt: formatTime(nowMs),
    windowSeconds: 60,
    streamRange: activeRange,
    streamRanges,
    summary: {
      rpm: totalRpm,
      requests60s,
      successRateText: `${weightedSuccess.toFixed(1)}%`,
      errorRateText: `${errorRate.toFixed(2)}%`,
      avgLatencyText: `${weightedAvg}ms`,
      p95LatencyText: `${weightedP95}ms`,
      failoverCount,
      activeRoutes: liveRoutes.length,
      totalRoutes: rows.length,
      health,
      healthLabel
    },
    buckets,
    routes: liveRoutes,
    events
  }
}
