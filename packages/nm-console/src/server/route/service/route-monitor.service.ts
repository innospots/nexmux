import { LatencyHistogram, type LatencyPercentiles, type RequestLogModel } from '@nexmux/nm-core'
import type { ConsoleRuntime, ConsoleServices } from '../../runtime/console-runtime.js'
import { asRecord, str } from '../../shared/query.js'
import { compactTokens, decisionOf, logClientName, logModelName, logProviderName } from '../../ops/mapper/ops.mapper.js'
import type {
  RouteGroupHealth,
  RouteLiveBucketVo,
  RouteLiveEventVo,
  RouteLiveModelRuleVo,
  RouteLiveRouteVo,
  RouteLiveStreamRangeVo,
  RouteMonitorLiveResult,
  RouteMonitorResult,
  RouteMonitorRouteRowVo
} from '../domain/vo/route-group.vo.js'
import { RouteCompatService } from './route-compat.service.js'
import type { ModelIndex } from './route-mapper.js'

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function formatTime(ms: number): string {
  const date = new Date(ms)
  return `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}:${pad2(date.getUTCSeconds())}`
}

function latencyStatsOf(logs: RequestLogModel[]): LatencyPercentiles {
  const histogram = new LatencyHistogram()
  for (const log of logs) histogram.record(log.latencyMs ?? 0)
  return histogram.summary()
}

function latencyMsText(stats: LatencyPercentiles, key: 'p50Ms' | 'p95Ms' | 'p99Ms'): string {
  return stats.count === 0 ? '—' : `${stats[key]}ms`
}

function minuteHistogramOf(logs: RequestLogModel[], now: number) {
  const byMinute = new Map<number, LatencyHistogram>()
  for (const log of logs) {
    const at = Date.parse(log.requestedAt)
    if (!Number.isFinite(at)) continue
    const minute = Math.floor(at / 60_000)
    const histogram = byMinute.get(minute) ?? new LatencyHistogram()
    histogram.record(log.latencyMs ?? 0)
    byMinute.set(minute, histogram)
  }
  const stats = latencyStatsOf(logs)
  const currentMinute = Math.floor(now / 60_000)
  const minutes = [currentMinute - 1, currentMinute].map((minute) => {
    const minuteStats = byMinute.get(minute)?.summary() ?? { count: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, avgMs: 0 }
    return {
      minute: new Date(minute * 60_000).toISOString(),
      samples: minuteStats.count,
      p50Ms: minuteStats.p50Ms,
      p95Ms: minuteStats.p95Ms,
      p99Ms: minuteStats.p99Ms,
      avgMs: minuteStats.avgMs
    }
  })
  return {
    windowSeconds: 60,
    samples: stats.count,
    p50Ms: stats.p50Ms,
    p95Ms: stats.p95Ms,
    p99Ms: stats.p99Ms,
    avgMs: stats.avgMs,
    minutes
  }
}

function healthOf(successRate: number, requests: number): RouteGroupHealth {
  if (requests === 0) return 'healthy'
  if (successRate >= 95) return 'healthy'
  if (successRate >= 85) return 'degraded'
  return 'down'
}

function numSetting(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** Route monitor (live + historical) read model with MEMORY_FIRST / DB fallback. */
export class RouteMonitorService {
  private readonly compat: RouteCompatService

  constructor(
    private readonly runtime: ConsoleRuntime,
    private readonly services: ConsoleServices
  ) {
    this.compat = new RouteCompatService(runtime, services)
  }

  private cached<T>(key: string, loader: () => Promise<T>): Promise<T> {
    const cache = this.services.cache
    if (cache === undefined) return loader()
    return cache.getOrSet(key, 3_000, loader)
  }

  async live(query: Record<string, unknown>): Promise<RouteMonitorLiveResult> {
    const mode = str(await this.runtime.settings.get('nexmux.service.liveMonitorMode')) || 'MEMORY_FIRST'
    const streamRange = str(query.streamRange) || 'live'
    if (streamRange !== 'live') {
      return this.cached(`route-monitor-live:day:${streamRange}`, async () => {
        const logs = await this.logsForDay(streamRange)
        const routes = await this.compat.list({ page: 1, pageSize: 200 })
        const index = await this.compat.modelIndex()
        return this.fromLogs(logs, routes.items, index, streamRange, 'DATABASE', false)
      })
    }
    if (mode === 'MEMORY_FIRST') {
      const reader = this.runtime.liveReader()
      if (reader) {
        try {
          const snapshot = await reader.snapshot({ streamRange })
          const summary = asRecord(snapshot?.summary)
          if (snapshot && numSetting(summary.requests60s, 0) > 0) {
            return { ...(snapshot as unknown as RouteMonitorLiveResult), source: 'MEMORY', fallback: false, streamRange }
          }
        } catch {
          // fall through to DB
        }
      }
      return this.cached(`route-monitor-live:${mode}:live`, async () => {
        const logs = await this.logsWindow(60)
        const routes = await this.compat.list({ page: 1, pageSize: 200 })
        const index = await this.compat.modelIndex()
        return this.fromLogs(logs, routes.items, index, 'live', 'DATABASE', true)
      })
    }
    return this.cached(`route-monitor-live:${mode}:live`, async () => {
      const logs = await this.logsWindow(60)
      const routes = await this.compat.list({ page: 1, pageSize: 200 })
      const index = await this.compat.modelIndex()
      return this.fromLogs(logs, routes.items, index, 'live', 'DATABASE', false)
    })
  }

  async overview(query: Record<string, unknown>): Promise<RouteMonitorResult> {
    const range = await this.overviewRange(query)
    const logs = await this.services.requestLog.listAll(range)
    const routes = await this.compat.list({ page: 1, pageSize: 200 })
    const index = await this.compat.modelIndex()
    const groups = routes.items.map((route) => {
      const routeLogs = logs.filter((log) => log.routeCode === route.code)
      const health = healthOf(rateOf(routeLogs), routeLogs.length)
      const gateways = [...new Set(routeLogs.map((log) => logClientName(log)).filter((name) => name !== '' && name !== '—'))]
      return {
        code: `${route.code}-group`,
        name: `${route.name}路由组`,
        customerName: gateways.length > 0 ? gateways.join('、') : '—',
        strategyLabel: route.strategyLabel,
        health,
        healthLabel: health === 'healthy' ? '健康' : health === 'degraded' ? '降级' : '异常',
        status: route.status,
        statusLabel: route.statusLabel,
        published: route.status === 'enabled',
        publishedLabel: route.status === 'enabled' ? '已发布' : '未发布',
        routeSummary: route.name,
        entranceSummary: gateways.length > 0 ? gateways.join('、') : '—',
        requestsText: String(routeLogs.length),
        successRateText: successRateText(routeLogs),
        avgLatencyText: avgLatencyText(routeLogs),
        p95LatencyText: p95LatencyText(routeLogs),
        failoverText: failoverText(routeLogs),
        costText: `$${routeLogs.reduce((sum, log) => sum + Number(log.cost ?? 0), 0).toFixed(2)}`,
        lastDecisionAt: routeLogs.at(-1)?.requestedAt ?? '—'
      }
    })
    const routesRows = this.monitorRows(logs, routes.items, index)
    const decisions = logs.slice(0, 100).map((log) => this.decisionOfLog(log))
    const requestedRoute = str(query.route).trim()
    const focusRoute = routesRows.find((row) => row.code === requestedRoute) ?? routesRows[0] ?? null
    return {
      range: {
        start: range.from ? range.from.toISOString().slice(0, 10) : '',
        end: range.to ? range.to.toISOString().slice(0, 10) : '',
        days: Math.max(1, range.days ?? 1)
      },
      summary: {
        requestsText: String(logs.length),
        activeGroups: groups.filter((group) => group.status === 'enabled').length,
        publishedGroups: groups.filter((group) => group.published).length,
        gatewayEntranceCount: new Set(logs.map((log) => str(log.subject?.clientCode))).size,
        successRateText: successRateText(logs),
        errorRateText: errorRateText(logs),
        failedRequests: logs.filter((log) => log.status !== 'SUCCESS').length,
        avgLatencyText: avgLatencyText(logs),
        p95LatencyText: p95LatencyText(logs),
        failoverCount: logs.filter((log) => log.failover).length,
        failoverText: failoverText(logs)
      },
      groups,
      routes: routesRows,
      focusRoute,
      focusDecisions: focusRoute ? decisions.filter((decision) => decision.routeCode === focusRoute.code) : [],
      routeOptions: routesRows.map((row) => ({ value: row.code, label: `${row.name}（${row.code}）` })),
      decisions
    }
  }

  private async logsForDay(day: string): Promise<RequestLogModel[]> {
    const from = new Date(`${day}T00:00:00Z`)
    if (Number.isNaN(from.getTime())) return []
    const to = new Date(from.getTime() + 86_399_999)
    return this.services.requestLog.listAll({ from, to })
  }

  private async logsWindow(seconds: number): Promise<RequestLogModel[]> {
    const now = Date.now()
    return this.services.requestLog.listAll({ from: new Date(now - seconds * 1000), to: new Date(now) })
  }

  private async overviewRange(query: Record<string, unknown>): Promise<{ from?: Date; to?: Date; days?: number }> {
    const start = str(query.start).trim().slice(0, 10)
    const end = str(query.end).trim().slice(0, 10)
    const from = /^\d{4}-\d{2}-\d{2}$/.test(start) ? new Date(`${start}T00:00:00Z`) : undefined
    const to = /^\d{4}-\d{2}-\d{2}$/.test(end) ? new Date(`${end}T23:59:59.999Z`) : undefined
    const days = from && to ? Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1) : 1
    return { ...(from ? { from } : {}), ...(to ? { to } : {}), days }
  }

  private monitorRows(
    logs: RequestLogModel[],
    routes: Awaited<ReturnType<RouteCompatService['list']>>['items'],
    index: ModelIndex
  ): RouteMonitorRouteRowVo[] {
    const codes = new Set<string>(routes.map((route) => route.code))
    for (const log of logs) if (log.routeCode) codes.add(log.routeCode)
    return [...codes].map((code) => {
      const route = routes.find((item) => item.code === code)
      const routeLogs = logs.filter((log) => log.routeCode === code)
      const latencies = routeLogs.map((log) => log.latencyMs ?? 0)
      const success = rateOf(routeLogs)
      const health = healthOf(success, routeLogs.length)
      const models = (route?.models ?? []).map((model) => {
        const meta = index.get(model.providerModelId ?? '') ?? [...index.values()].find((item) => `${item.providerCode}~${item.upstreamModelId}` === model.modelCode)
        const memberLogs = routeLogs.filter((log) => log.modelFamily === meta?.modelFamily || log.providerModelId === meta?.providerModelId)
        return {
          modelCode: model.modelCode,
          modelName: model.modelName,
          providerCode: meta?.providerCode ?? model.modelCode.split('~')[0] ?? '',
          providerName: meta?.providerName ?? model.providerSummary.split(' · ')[0] ?? '—',
          roleLabel: model.priority === 'P0' ? '主成员' : '备选成员',
          weight: model.weight,
          priority: model.priority,
          status: model.status,
          statusLabel: model.status === 'enabled' ? '启用' : '停用',
          requestsText: String(memberLogs.length),
          sharePercent: routeLogs.length === 0 ? 0 : Math.round((memberLogs.length / routeLogs.length) * 1000) / 10,
          successRateText: successRateText(memberLogs),
          avgLatencyText: avgLatencyText(memberLogs),
          p95LatencyText: p95LatencyText(memberLogs),
          failedText: String(memberLogs.filter((log) => log.status !== 'SUCCESS').length)
        }
      })
      const last = routeLogs[0]
      return {
        code,
        name: route?.name ?? code,
        alias: route?.alias ?? code,
        typeLabel: route?.typeLabel ?? '单模型',
        path: route?.path ?? '/v1/chat/completions',
        routeGroupCode: `${code}-group`,
        routeGroupName: `${route?.name ?? code}路由组`,
        strategyLabel: route?.strategyLabel ?? '—',
        status: route?.status ?? 'enabled',
        statusLabel: route?.statusLabel ?? '启用',
        health,
        healthLabel: health === 'healthy' ? '健康' : health === 'degraded' ? '降级' : '异常',
        healthSummary: health === 'healthy' ? '调用稳定' : health === 'degraded' ? '成功率波动' : '失败率偏高',
        requestsText: String(routeLogs.length),
        successRateText: successRateText(routeLogs),
        avgLatencyText: avgLatencyText(routeLogs),
        p95LatencyText: p95LatencyText(routeLogs),
        failoverRateText: failoverText(routeLogs),
        failoverCount: routeLogs.filter((log) => log.failover).length,
        failedRequests: routeLogs.filter((log) => log.status !== 'SUCCESS').length,
        failedRequestsText: String(routeLogs.filter((log) => log.status !== 'SUCCESS').length),
        tokensText: compactTokens(routeLogs.reduce((sum, log) => sum + log.totalTokens, 0)),
        costText: `$${routeLogs.reduce((sum, log) => sum + Number(log.cost ?? 0), 0).toFixed(2)}`,
        modelsText: `${models.length} 个模型`,
        modelsCount: models.length,
        enabledModels: models.filter((model) => model.status === 'enabled').length,
        lastDecisionAt: last?.requestedAt ?? '—',
        lastOutcome: last?.status === 'SUCCESS' ? 'success' : 'failed',
        lastModel: last ? logModelName(last) : '',
        lastProvider: last ? logProviderName(last) : '',
        models,
        _latencies: latencies
      } as RouteMonitorRouteRowVo & { _latencies?: number[] }
    })
  }

  private decisionOfLog(log: RequestLogModel) {
    const decision = decisionOf(log)
    return {
      id: log.requestId,
      time: `${log.requestedAt.slice(11, 19)}`,
      gatewayEntrance: logClientName(log),
      customerName: logClientName(log),
      routeGroupCode: `${log.routeCode ?? 'unknown'}-group`,
      routeGroupName: str(log.subject?.routeGroupName) || `${str(log.subject?.routeName) || log.routeCode || '路由'}路由组`,
      routeCode: log.routeCode ?? '',
      routeName: str(log.subject?.routeName) || log.routeCode || '',
      model: logModelName(log),
      provider: logProviderName(log),
      outcome: (log.failover ? 'fallback' : log.status === 'SUCCESS' ? 'success' : 'failed') as 'success' | 'fallback' | 'failed',
      outcomeLabel: log.failover ? 'Failover' : log.status === 'SUCCESS' ? '成功' : '失败',
      httpStatus: log.httpStatus ?? 0,
      latencyMs: log.latencyMs ?? 0,
      latencyText: `${log.latencyMs ?? 0}ms`,
      ttftText: log.ttftMs === null ? '—' : `${log.ttftMs}ms`,
      tokensText: compactTokens(log.totalTokens),
      fallbackLabel: log.failover ? '已切换' : '未切换',
      summary: str(decision.ruleSummary) || str(log.errorCode) || '完成'
    }
  }

  private fromLogs(
    logs: RequestLogModel[],
    routes: Awaited<ReturnType<RouteCompatService['list']>>['items'],
    index: ModelIndex,
    streamRange: string,
    source: 'MEMORY' | 'DATABASE',
    fallback: boolean
  ): RouteMonitorLiveResult {
    const now = Date.now()
    const summaryStats = latencyStatsOf(logs)
    const bucketCount = 12
    const bucketSeconds = 5
    const buckets: RouteLiveBucketVo[] = []
    const bucketStart = Math.floor(now / 5000) * 5000
    for (let i = 0; i < bucketCount; i += 1) {
      const start = bucketStart - (bucketCount - 1 - i) * bucketSeconds * 1000
      const end = start + bucketSeconds * 1000
      const inBucket = logs.filter((log) => {
        const at = Date.parse(log.requestedAt)
        return at >= start && at < end
      })
      buckets.push({
        time: formatTime(start),
        label: i === bucketCount - 1 ? '现在' : `-${(bucketCount - 1 - i) * bucketSeconds}s`,
        requests: inBucket.length,
        errors: inBucket.filter((log) => log.status !== 'SUCCESS').length,
        latencyMs: inBucket.length === 0 ? 0 : Math.round(inBucket.reduce((sum, log) => sum + (log.latencyMs ?? 0), 0) / inBucket.length)
      })
    }
    const totalRequests = logs.length
    const successRate = rateOf(logs)
    const health = healthOf(successRate, totalRequests)
    const liveRoutes: RouteLiveRouteVo[] = routes
      .map((route) => {
        const routeLogs = logs.filter((log) => log.routeCode === route.code)
        const latencies = routeLogs.map((log) => (log.latencyMs ?? 0))
        const routeStats = latencyStatsOf(routeLogs)
        const models: RouteLiveModelRuleVo[] = route.models.map((model) => {
          const meta = index.get(model.providerModelId ?? '') ?? [...index.values()].find((item) => `${item.providerCode}~${item.upstreamModelId}` === model.modelCode)
          return {
            modelCode: model.modelCode,
            modelName: model.modelName,
            providerName: meta?.providerName ?? model.providerSummary.split(' · ')[0] ?? '—',
            roleLabel: model.priority === 'P0' ? '主成员' : '备选成员',
            weight: model.weight,
            priority: model.priority,
            statusLabel: model.status === 'enabled' ? '启用' : '停用'
          }
        })
        const avg = latencies.length === 0 ? 0 : Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        return {
          code: route.code,
          name: route.name,
          routeGroupCode: `${route.code}-group`,
          routeGroupName: `${route.name}路由组`,
          strategy: route.strategy,
          strategyLabel: route.strategyLabel,
          strategySummary: route.strategySummary,
          decisionRules: [`策略 ${route.strategyLabel}`, `${models.length} 个模型成员`],
          health: healthOf(rateOf(routeLogs), routeLogs.length),
          healthLabel: healthOf(rateOf(routeLogs), routeLogs.length) === 'healthy' ? '健康' : '降级',
          healthSummary: `${routeLogs.length} 次请求`,
          rpm: Math.round((routeLogs.length / 60) * 60) / 1,
          requests60s: routeLogs.length,
          sharePercent: totalRequests === 0 ? 0 : Math.round((routeLogs.length / totalRequests) * 1000) / 10,
          successRateText: successRateText(routeLogs),
          avgLatencyText: `${avg}ms`,
          p50LatencyText: latencyMsText(routeStats, 'p50Ms'),
          p95LatencyText: latencyMsText(routeStats, 'p95Ms'),
          p99LatencyText: latencyMsText(routeStats, 'p99Ms'),
          primaryModel: route.models[0]?.modelName ?? '—',
          primaryProvider: models[0]?.providerName ?? '—',
          failoverCount: routeLogs.filter((log) => log.failover).length,
          spark: buckets.map((bucket) => Math.round((routeLogs.length / Math.max(1, totalRequests)) * bucket.requests)),
          models
        }
      })
      .filter((route) => route.requests60s > 0 || routes.length <= 20)
      .sort((a, b) => b.rpm - a.rpm)
    const events: RouteLiveEventVo[] = logs.slice(0, 50).map((log) => {
      const decision = decisionOf(log)
      const outcome = log.failover ? 'fallback' : log.status === 'SUCCESS' ? 'success' : 'failed'
      return {
        id: log.requestId,
        time: log.requestedAt.slice(11, 19),
        routeCode: log.routeCode ?? '',
        routeName: str(log.subject?.routeName) || log.routeCode || '',
        routeGroupCode: `${log.routeCode ?? ''}-group`,
        routeGroupName: str(log.subject?.routeGroupName) || '默认分组',
        gatewayEntrance: logClientName(log),
        modelName: logModelName(log),
        providerName: logProviderName(log),
        outcome,
        outcomeLabel: outcome === 'success' ? '成功' : outcome === 'fallback' ? 'Failover' : '失败',
        httpStatus: log.httpStatus ?? 500,
        latencyMs: log.latencyMs ?? 0,
        latencyText: `${log.latencyMs ?? 0}ms`,
        ttftText: log.ttftMs === null ? '—' : `${log.ttftMs}ms`,
        fallbackLabel: log.failover ? '主成员失败 → 备用接管' : '未切换',
        summary: str(decision.ruleSummary) || `${logModelName(log)} 返回 HTTP ${log.httpStatus ?? 500}`,
        ruleCode: str(decision.strategy) || 'FIXED',
        ruleName: str(decision.ruleName) || '路由策略',
        ruleSummary: str(decision.ruleSummary) || '按路由策略匹配',
        ruleDetail: str(decision.ruleDetail) || '按当前路由配置执行',
        steps: Array.isArray(decision.steps) ? decision.steps.map(String) : []
      }
    })
    const streamRanges: RouteLiveStreamRangeVo[] = [
      { value: 'live', label: '实时', countText: String(logs.length), live: true },
      { value: dayString(new Date()), label: '今天', countText: String(logs.length), live: false }
    ]
    const avgLatency = average(latenciesOf(logs))
    return {
      generatedAt: new Date().toISOString(),
      windowSeconds: 60,
      streamRange,
      streamRanges,
      summary: {
        rpm: totalRequests,
        requests60s: totalRequests,
        successRateText: successRateText(logs),
        errorRateText: errorRateText(logs),
        avgLatencyText: `${avgLatency}ms`,
        p50LatencyText: latencyMsText(summaryStats, 'p50Ms'),
        p95LatencyText: latencyMsText(summaryStats, 'p95Ms'),
        p99LatencyText: latencyMsText(summaryStats, 'p99Ms'),
        failoverCount: logs.filter((log) => log.failover).length,
        activeRoutes: liveRoutes.filter((route) => route.requests60s > 0).length,
        totalRoutes: routes.length,
        health,
        healthLabel: health === 'healthy' ? '健康' : health === 'degraded' ? '降级' : '异常'
      },
      buckets,
      histogram: minuteHistogramOf(logs, now),
      routes: liveRoutes,
      events,
      source,
      fallback
    }
  }
}

function dayString(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function latenciesOf(logs: RequestLogModel[]): number[] {
  return logs.map((log) => log.latencyMs ?? 0)
}

function average(values: number[]): number {
  return values.length === 0 ? 0 : Math.round(values.reduce((a, b) => a + b, 0) / values.length)
}

function rateOf(logs: RequestLogModel[]): number {
  return logs.length === 0 ? 100 : (logs.filter((log) => log.status === 'SUCCESS').length / logs.length) * 100
}

function successRateText(logs: RequestLogModel[]): string {
  return logs.length === 0 ? '—' : `${rateOf(logs).toFixed(1)}%`
}

function errorRateText(logs: RequestLogModel[]): string {
  return logs.length === 0 ? '—' : `${(100 - rateOf(logs)).toFixed(2)}%`
}

function avgLatencyText(logs: RequestLogModel[]): string {
  return logs.length === 0 ? '—' : `${average(latenciesOf(logs))}ms`
}

function p95LatencyText(logs: RequestLogModel[]): string {
  return latencyMsText(latencyStatsOf(logs), 'p95Ms')
}

function failoverText(logs: RequestLogModel[]): string {
  if (logs.length === 0) return '—'
  return `${((logs.filter((log) => log.failover).length / logs.length) * 100).toFixed(1)}%`
}
