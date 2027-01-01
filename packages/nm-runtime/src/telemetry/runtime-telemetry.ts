import { Counter, Gauge, Histogram, Registry } from 'prom-client'
import { LatencyHistogram } from '@nexmux/nm-core'
import type { PolicyMetricsSink } from '../policy/types.js'

export interface GatewayTelemetryEvent {
  at: number
  requestId: string
  routeCode: string
  routeName: string
  clientCode: string
  modelName: string
  providerName: string
  providerCode: string
  protocol: string
  stream: boolean
  status: 'SUCCESS' | 'ERROR' | 'CANCELLED'
  httpStatus: number
  latencyMs: number
  ttftMs: number | null
  failover: boolean
  attempts: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  currency: string | null
  cost: string | null
  outcome: 'success' | 'fallback' | 'failed'
  summary: string
  failureCode?: string
}

function formatClock(ms: number): string {
  const date = new Date(ms)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000
}

function latencyText(value: number, count: number): string {
  return count === 0 ? '—' : `${value}ms`
}

/** Prometheus + live in-memory telemetry for the runtime gateway. */
export class RuntimeTelemetry {
  readonly registry = new Registry()
  private readonly events: GatewayTelemetryEvent[] = []
  private readonly maxEvents = 5000
  /** Per-UTC-minute HdrHistograms (total + per route) retained for the live minute histogram. */
  private readonly minuteHistograms = new Map<number, LatencyHistogram>()
  private readonly routeMinuteHistograms = new Map<string, Map<number, LatencyHistogram>>()
  private readonly requestsCounter: Counter<string>
  private readonly tokensCounter: Counter<string>
  private readonly latencyHistogram: Histogram<string>
  private readonly ttftHistogram: Histogram<string>
  private readonly costCounter: Counter<string>
  private readonly policyEvents: Counter<string>
  private readonly policyGauges: Gauge<string>
  private readonly circuitStateGauge: Gauge<string>
  private readonly jobRuns: Counter<string>
  private readonly jobLastSuccess: Gauge<string>
  private readonly costReconciliationChecked: Gauge<string>
  private readonly costReconciliationMismatches: Gauge<string>
  private readonly quotaCounterRepairs: Gauge<string>
  private readonly streamUsageMissing: Gauge<string>
  private readonly observerDropped: Counter<string>
  private readonly observerProcessed: Counter<string>
  private observerSink?: (event: GatewayTelemetryEvent) => void

  constructor() {
    this.requestsCounter = new Counter({
      name: 'nexmux_gateway_requests_total',
      help: 'Total gateway requests by route, protocol and result',
      labelNames: ['route', 'protocol', 'status', 'code'],
      registers: [this.registry]
    })
    this.tokensCounter = new Counter({
      name: 'nexmux_gateway_tokens_total',
      help: 'Total gateway tokens by route and direction',
      labelNames: ['route', 'direction'],
      registers: [this.registry]
    })
    this.latencyHistogram = new Histogram({
      name: 'nexmux_gateway_request_duration_ms',
      help: 'Gateway request latency in milliseconds',
      labelNames: ['route', 'stream'],
      buckets: [10, 25, 50, 100, 200, 400, 800, 1500, 3000, 8000, 30000],
      registers: [this.registry]
    })
    this.ttftHistogram = new Histogram({
      name: 'nexmux_gateway_ttft_ms',
      help: 'Gateway time to first token in milliseconds',
      labelNames: ['route'],
      buckets: [5, 10, 25, 50, 100, 200, 400, 800, 1500, 3000, 8000],
      registers: [this.registry]
    })
    this.costCounter = new Counter({
      name: 'nexmux_gateway_billed_cost_total',
      help: 'Total billed cost by route and currency',
      labelNames: ['route', 'currency'],
      registers: [this.registry]
    })
    this.policyEvents = new Counter({
      name: 'nexmux_policy_events_total',
      help: 'Policy engine events',
      labelNames: ['metric', 'labels'],
      registers: [this.registry]
    })
    this.policyGauges = new Gauge({
      name: 'nexmux_policy_gauge',
      help: 'Policy engine gauges',
      labelNames: ['metric', 'labels'],
      registers: [this.registry]
    })
    this.circuitStateGauge = new Gauge({
      name: 'nexmux_gateway_circuit_state',
      help: 'Circuit breaker state (0 closed, 1 open, 2 half-open, 3 other)',
      labelNames: ['target'],
      registers: [this.registry]
    })
    this.jobRuns = new Counter({
      name: 'nexmux_job_runs_total',
      help: 'Scheduled maintenance job runs by job and status',
      labelNames: ['job', 'status'],
      registers: [this.registry]
    })
    this.jobLastSuccess = new Gauge({
      name: 'nexmux_job_last_success_timestamp_seconds',
      help: 'Unix timestamp of the last successful scheduled job run',
      labelNames: ['job'],
      registers: [this.registry]
    })
    this.costReconciliationChecked = new Gauge({
      name: 'nexmux_cost_reconciliation_checked',
      help: 'Request logs checked by the last cost reconciliation run',
      registers: [this.registry]
    })
    this.costReconciliationMismatches = new Gauge({
      name: 'nexmux_cost_reconciliation_mismatches',
      help: 'Cost mismatches found by the last cost reconciliation run',
      registers: [this.registry]
    })
    this.quotaCounterRepairs = new Gauge({
      name: 'nexmux_quota_counter_reconcile_repaired',
      help: 'Quota counter rows repaired by the last reconcile run',
      registers: [this.registry]
    })
    this.streamUsageMissing = new Gauge({
      name: 'nexmux_stream_usage_missing',
      help: 'Streaming requests missing usage in the last audit run',
      registers: [this.registry]
    })
    this.observerDropped = new Counter({
      name: 'observer_dropped_total',
      help: 'Telemetry observer events dropped or failed by observer and reason',
      labelNames: ['observer', 'reason'],
      registers: [this.registry]
    })
    this.observerProcessed = new Counter({
      name: 'observer_processed_total',
      help: 'Telemetry observer events processed by observer and outcome',
      labelNames: ['observer', 'outcome'],
      registers: [this.registry]
    })
  }

  /** Attach a bounded observer dispatcher sink for completed gateway events. */
  setObserverSink(sink: (event: GatewayTelemetryEvent) => void): void {
    this.observerSink = sink
  }

  recordObserverDrop(observer: string, reason: string): void {
    this.observerDropped.inc({ observer, reason })
  }

  recordObserverProcessed(observer: string, outcome: 'success' | 'error' | 'timeout'): void {
    this.observerProcessed.inc({ observer, outcome })
  }

  /** Policy metrics sink publishing into Prometheus. */
  policySink(): PolicyMetricsSink {
    return {
      increment: (name, labels = {}, value = 1) => {
        this.policyEvents.inc({ metric: name, labels: formatLabels(labels) }, value)
      },
      gauge: (name, value, labels = {}) => {
        this.policyGauges.set({ metric: name, labels: formatLabels(labels) }, value)
      }
    }
  }

  recordCircuitState(target: string, state: string): void {
    const code = state === 'CLOSED' ? 0 : state === 'OPEN' ? 1 : state === 'HALF_OPEN' ? 2 : 3
    this.circuitStateGauge.set({ target }, code)
  }

  /** Record a scheduled maintenance job run and its last result gauges. */
  recordJobRun(
    job: string,
    status: 'success' | 'error',
    details: {
      costChecked?: number
      costMismatches?: number
      quotaRepairs?: number
      streamUsageMissing?: number
    } = {}
  ): void {
    this.jobRuns.inc({ job, status })
    if (status === 'success') this.jobLastSuccess.set({ job }, Date.now() / 1000)
    if (details.costChecked !== undefined) this.costReconciliationChecked.set(details.costChecked)
    if (details.costMismatches !== undefined) this.costReconciliationMismatches.set(details.costMismatches)
    if (details.quotaRepairs !== undefined) this.quotaCounterRepairs.set(details.quotaRepairs)
    if (details.streamUsageMissing !== undefined) this.streamUsageMissing.set(details.streamUsageMissing)
  }

  record(event: GatewayTelemetryEvent): void {
    this.requestsCounter.inc({
      route: event.routeCode || 'unknown',
      protocol: event.protocol,
      status: event.status,
      code: event.failureCode ?? 'OK'
    })
    this.latencyHistogram.observe({ route: event.routeCode || 'unknown', stream: String(event.stream) }, event.latencyMs)
    if (event.ttftMs !== null) this.ttftHistogram.observe({ route: event.routeCode || 'unknown' }, event.ttftMs)
    if (event.inputTokens > 0) this.tokensCounter.inc({ route: event.routeCode || 'unknown', direction: 'input' }, event.inputTokens)
    if (event.outputTokens > 0) this.tokensCounter.inc({ route: event.routeCode || 'unknown', direction: 'output' }, event.outputTokens)
    if (event.cost !== null && event.currency !== null) {
      const numeric = Number(event.cost)
      if (Number.isFinite(numeric) && numeric > 0) {
        this.costCounter.inc({ route: event.routeCode || 'unknown', currency: event.currency }, numeric)
      }
    }
    this.observerSink?.(event)
    this.events.push(event)
    if (this.events.length > this.maxEvents) this.events.splice(0, this.events.length - this.maxEvents)
    const minute = Math.floor(event.at / 60_000)
    const totalMinute = this.minuteHistograms.get(minute) ?? new LatencyHistogram()
    totalMinute.record(event.latencyMs)
    this.minuteHistograms.set(minute, totalMinute)
    for (const key of [...this.minuteHistograms.keys()]) {
      if (key < minute - 2) this.minuteHistograms.delete(key)
    }
    if (event.routeCode !== '') {
      let byMinute = this.routeMinuteHistograms.get(event.routeCode)
      if (byMinute === undefined) {
        byMinute = new Map()
        this.routeMinuteHistograms.set(event.routeCode, byMinute)
      }
      const routeHistogram = byMinute.get(minute) ?? new LatencyHistogram()
      routeHistogram.record(event.latencyMs)
      byMinute.set(minute, routeHistogram)
      for (const key of [...byMinute.keys()]) {
        if (key < minute - 2) byMinute.delete(key)
      }
    }
  }

  async metricsText(): Promise<string> {
    return this.registry.metrics()
  }

  /** Build the live monitoring snapshot consumed by the console monitor page. */
  snapshot(input: Record<string, unknown> = {}): Record<string, unknown> {
    const streamRange = typeof input.streamRange === 'string' ? input.streamRange : 'live'
    const now = Date.now()
    const events = this.events.filter((event) => event.at >= now - 60_000)
    const bucketCount = 12
    const bucketSeconds = 5
    const bucketStart = Math.floor(now / 5000) * 5000
    const buckets = Array.from({ length: bucketCount }, (_, index) => {
      const start = bucketStart - (bucketCount - 1 - index) * bucketSeconds * 1000
      const end = start + bucketSeconds * 1000
      const inBucket = events.filter((event) => event.at >= start && event.at < end)
      const latencies = inBucket.map((event) => event.latencyMs)
      return {
        time: formatClock(start),
        label: index === bucketCount - 1 ? '现在' : `-${(bucketCount - 1 - index) * bucketSeconds}s`,
        requests: inBucket.length,
        errors: inBucket.filter((event) => event.status !== 'SUCCESS').length,
        latencyMs: latencies.length === 0 ? 0 : Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
      }
    })
    const total = events.length
    const success = events.filter((event) => event.status === 'SUCCESS').length
    const successRate = total === 0 ? 100 : (success / total) * 100
    const latencies = events.map((event) => event.latencyMs)
    const latencyHistogram = new LatencyHistogram()
    latencyHistogram.recordAll(latencies)
    const latencyStats = latencyHistogram.summary()
    const errors = total - success
    const failovers = events.filter((event) => event.failover).length
    const routeCodes = [...new Set(events.map((event) => event.routeCode).filter((code) => code !== ''))]
    const routes = routeCodes.map((code) => {
      const routeEvents = events.filter((event) => event.routeCode === code)
      const routeSuccess = routeEvents.filter((event) => event.status === 'SUCCESS').length
      const routeRate = routeEvents.length === 0 ? 100 : (routeSuccess / routeEvents.length) * 100
      const routeLatencies = routeEvents.map((event) => event.latencyMs)
      const avg = routeLatencies.length === 0 ? 0 : Math.round(routeLatencies.reduce((a, b) => a + b, 0) / routeLatencies.length)
      const routeHistogram = new LatencyHistogram()
      routeHistogram.recordAll(routeLatencies)
      const routeStats = routeHistogram.summary()
      const first = routeEvents[0]!
      const health = routeRate >= 95 ? 'healthy' : routeRate >= 85 ? 'degraded' : 'down'
      return {
        code,
        name: first.routeName || code,
        routeGroupCode: `${code}-group`,
        routeGroupName: `${first.routeName || code}路由组`,
        strategy: 'FIXED',
        strategyLabel: '固定',
        strategySummary: '实时路由',
        decisionRules: ['实时路由'],
        health,
        healthLabel: health === 'healthy' ? '健康' : health === 'degraded' ? '降级' : '异常',
        healthSummary: `${routeEvents.length} 次请求`,
        rpm: routeEvents.length,
        requests60s: routeEvents.length,
        sharePercent: total === 0 ? 0 : Math.round((routeEvents.length / total) * 1000) / 10,
        successRateText: `${routeRate.toFixed(1)}%`,
        avgLatencyText: `${avg}ms`,
        p50LatencyText: latencyText(routeStats.p50Ms, routeStats.count),
        p95LatencyText: latencyText(routeStats.p95Ms, routeStats.count),
        p99LatencyText: latencyText(routeStats.p99Ms, routeStats.count),
        primaryModel: routeEvents.find((event) => event.modelName !== '')?.modelName ?? '—',
        primaryProvider: routeEvents.find((event) => event.providerName !== '')?.providerName ?? '—',
        failoverCount: routeEvents.filter((event) => event.failover).length,
        spark: buckets.map((bucket) => Math.round((routeEvents.length / Math.max(1, total)) * bucket.requests)),
        models: []
      }
    })
    const currentMinute = Math.floor(now / 60_000)
    const minuteBuckets = [currentMinute - 1, currentMinute].map((minute) => {
      const histogram = this.minuteHistograms.get(minute)
      const stats = histogram?.summary() ?? { count: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, avgMs: 0 }
      return {
        minute: new Date(minute * 60_000).toISOString(),
        samples: stats.count,
        p50Ms: stats.p50Ms,
        p95Ms: stats.p95Ms,
        p99Ms: stats.p99Ms,
        avgMs: stats.avgMs
      }
    })
    const minuteHistogram = {
      windowSeconds: 60,
      samples: latencyStats.count,
      p50Ms: latencyStats.p50Ms,
      p95Ms: latencyStats.p95Ms,
      p99Ms: latencyStats.p99Ms,
      avgMs: latencyStats.avgMs,
      minutes: minuteBuckets
    }
    const routeEvents = [...events].reverse()
    const liveEvents = routeEvents.slice(0, 50).map((event) => ({
      id: event.requestId,
      time: formatClock(event.at),
      routeCode: event.routeCode,
      routeName: event.routeName || event.routeCode,
      routeGroupCode: `${event.routeCode}-group`,
      routeGroupName: `${event.routeName || event.routeCode}路由组`,
      gatewayEntrance: event.clientCode || '—',
      modelName: event.modelName || '—',
      providerName: event.providerName || '—',
      outcome: event.outcome,
      outcomeLabel: event.outcome === 'success' ? '成功' : event.outcome === 'fallback' ? 'Failover' : '失败',
      httpStatus: event.httpStatus,
      latencyMs: Math.round(event.latencyMs),
      latencyText: `${Math.round(event.latencyMs)}ms`,
      ttftText: event.ttftMs === null ? '—' : `${Math.round(event.ttftMs)}ms`,
      fallbackLabel: event.failover ? '已切换备用模型' : '未切换',
      summary: event.summary,
      ruleCode: 'FIXED',
      ruleName: '路由策略',
      ruleSummary: event.summary,
      ruleDetail: event.providerName || '',
      steps: []
    }))
    return {
      generatedAt: new Date(now).toISOString(),
      windowSeconds: 60,
      streamRange,
      streamRanges: [
        { value: 'live', label: '实时', countText: String(total), live: true },
        { value: new Date(now).toISOString().slice(0, 10), label: '今天', countText: String(total), live: false }
      ],
      summary: {
        rpm: total,
        requests60s: total,
        successRateText: total === 0 ? '—' : `${successRate.toFixed(1)}%`,
        errorRateText: total === 0 ? '—' : `${(100 - successRate).toFixed(2)}%`,
        avgLatencyText: latencies.length === 0 ? '—' : `${Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)}ms`,
        p50LatencyText: latencyText(latencyStats.p50Ms, latencyStats.count),
        p95LatencyText: latencyText(latencyStats.p95Ms, latencyStats.count),
        p99LatencyText: latencyText(latencyStats.p99Ms, latencyStats.count),
        failoverCount: failovers,
        activeRoutes: routes.length,
        totalRoutes: routes.length,
        health: successRate >= 95 ? 'healthy' : successRate >= 85 ? 'degraded' : 'down',
        healthLabel: successRate >= 95 ? '健康' : successRate >= 85 ? '降级' : '异常'
      },
      buckets,
      histogram: minuteHistogram,
      routes,
      events: liveEvents
    }
  }

  recentEvents(): GatewayTelemetryEvent[] {
    return [...this.events]
  }

  reset(): void {
    this.events.length = 0
    this.minuteHistograms.clear()
    this.routeMinuteHistograms.clear()
    this.registry.resetMetrics()
  }
}

function formatLabels(labels: Readonly<Record<string, string>>): string {
  return Object.entries(labels)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join(',')
}

void round
