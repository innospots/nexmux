import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import { csrfFetch } from '../http.js'

interface LiveBucket {
  time: string
  label: string
  requests: number
  errors: number
  latencyMs: number
}

interface LiveModelRule {
  modelCode: string
  modelName: string
  providerName: string
  roleLabel: string
  weight: number
  priority: string
  statusLabel: string
}

interface LiveRoute {
  code: string
  name: string
  routeGroupCode: string
  routeGroupName: string
  strategy: string
  strategyLabel: string
  strategySummary: string
  decisionRules: string[]
  health: 'healthy' | 'degraded' | 'down'
  healthLabel: string
  healthSummary: string
  rpm: number
  requests60s: number
  sharePercent: number
  successRateText: string
  avgLatencyText: string
  p50LatencyText?: string
  p95LatencyText: string
  p99LatencyText?: string
  primaryModel: string
  primaryProvider: string
  failoverCount: number
  spark: number[]
  models: LiveModelRule[]
}

interface LiveEvent {
  id: string
  time: string
  routeCode: string
  routeName: string
  routeGroupCode: string
  routeGroupName: string
  gatewayEntrance: string
  modelName: string
  providerName: string
  outcome: 'success' | 'fallback' | 'failed'
  outcomeLabel: string
  httpStatus: number
  latencyMs: number
  latencyText: string
  ttftText: string
  fallbackLabel: string
  summary: string
  ruleCode: string
  ruleName: string
  ruleSummary: string
  ruleDetail: string
  steps: string[]
}

interface LiveSummary {
  rpm: number
  requests60s: number
  successRateText: string
  errorRateText: string
  avgLatencyText: string
  p50LatencyText?: string
  p95LatencyText: string
  p99LatencyText?: string
  failoverCount: number
  activeRoutes: number
  totalRoutes: number
  health: 'healthy' | 'degraded' | 'down'
  healthLabel: string
}

interface LiveStreamRange {
  value: string
  label: string
  countText: string
  live: boolean
}

interface LiveResponse {
  generatedAt: string
  windowSeconds: number
  streamRange: string
  streamRanges: LiveStreamRange[]
  summary: LiveSummary
  buckets: LiveBucket[]
  routes: LiveRoute[]
  events: LiveEvent[]
}

const OUTCOME_FILTERS: Array<{ value: 'all' | LiveEvent['outcome']; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'success', label: '成功' },
  { value: 'fallback', label: 'Failover' },
  { value: 'failed', label: '失败' }
]

interface ApiEnvelope<T> {
  success?: boolean
  data?: T
  message?: string
}

export interface RouteLiveMonitorProps {
  /** Live snapshot endpoint. Defaults to the nexmux runtime live telemetry endpoint. */
  endpoint?: string
  /** Poll interval in milliseconds. Defaults to 3 seconds. */
  intervalMs?: number
}

type DrawerState =
  | { type: 'event'; event: LiveEvent }
  | { type: 'rules'; route: LiveRoute }
  | null

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  )
}

function outcomeClass(outcome: LiveEvent['outcome']): string {
  return outcome === 'failed' ? 'is-failed' : outcome === 'fallback' ? 'is-fallback' : 'is-success'
}

/**
 * Real-time route monitoring page body.
 *
 * Polls `/api/d/route-monitor-live` every few seconds and renders:
 * 1. a compact live board (throughput, success rate, P95 + 60s sparkline),
 * 2. real-time route execution status with decision rules,
 * 3. real-time execution stream with per-event detail and rule drawers.
 */
export function RouteLiveMonitor({
  endpoint = '/api/d/route-monitor-live',
  intervalMs = 3000
}: RouteLiveMonitorProps) {
  const [data, setData] = useState<LiveResponse | null>(null)
  const [initialLoading, setInitialLoading] = useState(true)
  const [error, setError] = useState('')
  const [paused, setPaused] = useState(false)
  const [streamRange, setStreamRange] = useState('live')
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | LiveEvent['outcome']>('all')
  const [drawer, setDrawer] = useState<DrawerState>(null)
  const streamRangeRef = useRef('live')
  const requestSeq = useRef(0)
  const gradientId = `rlm-area-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  const load = useCallback(
    async (range?: string): Promise<void> => {
      const activeRange = range ?? streamRangeRef.current
      const seq = requestSeq.current + 1
      requestSeq.current = seq
      try {
        const query = activeRange === 'live' ? '' : `?streamRange=${encodeURIComponent(activeRange)}`
        const response = await csrfFetch(`${endpoint}${query}`, {
          credentials: 'include',
          headers: { accept: 'application/json' }
        })
        const payload = (await response.json().catch(() => null)) as ApiEnvelope<LiveResponse> | null
        if (!response.ok || payload?.success === false || !payload?.data) {
          throw new Error(payload?.message || `请求失败（HTTP ${response.status}）`)
        }
        if (seq !== requestSeq.current) return
        setData(payload.data)
        setError('')
      } catch (cause) {
        if (seq !== requestSeq.current) return
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        if (seq === requestSeq.current) setInitialLoading(false)
      }
    },
    [endpoint]
  )

  const selectStreamRange = (value: string): void => {
    if (value === streamRange) return
    streamRangeRef.current = value
    setStreamRange(value)
    void load(value)
  }

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (paused) return
    const timer = window.setInterval(() => {
      void load()
    }, intervalMs)
    return () => window.clearInterval(timer)
  }, [paused, load, intervalMs])

  useEffect(() => {
    if (drawer === null) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setDrawer(null)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [drawer])

  const togglePaused = (): void => {
    if (paused) {
      setPaused(false)
      void load()
    } else {
      setPaused(true)
    }
  }

  if (data === null && initialLoading) {
    return (
      <section className="rlb rlb-state rlm" aria-label="路由监控">
        <span className="rlb-live-dot" aria-hidden="true" />
        <span>正在连接实时路由监控…</span>
      </section>
    )
  }

  if (data === null) {
    return (
      <section className="rlb rlb-state rlm" aria-label="路由监控">
        <span className="rlb-state-title">实时路由监控暂不可用</span>
        <span className="rlb-state-desc">{error || '未能获取实时数据'}</span>
        <button type="button" className="rlb-btn" onClick={() => void load()}>
          重试
        </button>
      </section>
    )
  }

  const { summary, buckets, routes, events, streamRanges } = data
  const visibleEvents = events.filter((event) => outcomeFilter === 'all' || event.outcome === outcomeFilter)
  const maxRequests = Math.max(...buckets.map((bucket) => bucket.requests), 1)
  const chartWidth = 900
  const chartHeight = 110
  const topPad = 8
  const bottomPad = 10
  const points = buckets.map((bucket, index) => {
    const x = buckets.length <= 1 ? chartWidth / 2 : (index / (buckets.length - 1)) * chartWidth
    const y = chartHeight - bottomPad - (bucket.requests / maxRequests) * (chartHeight - bottomPad - topPad)
    return { x, y, bucket }
  })
  const linePath = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
    .join(' ')
  const areaPath = `${linePath} L${chartWidth} ${chartHeight - bottomPad} L0 ${chartHeight - bottomPad} Z`
  const peak = Math.max(...buckets.map((bucket) => bucket.requests), 0)

  const openEventDetail = (event: LiveEvent): void => setDrawer({ type: 'event', event })
  const openRules = (route: LiveRoute): void => setDrawer({ type: 'rules', route })
  const drawerTitle = drawer?.type === 'event' ? '流水详情' : drawer?.type === 'rules' ? '决策规则' : ''
  const drawerRoute = drawer?.type === 'rules' ? drawer.route : drawer?.type === 'event' ? routes.find((route) => route.code === drawer.event.routeCode) ?? null : null

  return (
    <div className="rlm">
      <section className={`rlb rlm-board ${paused ? 'is-paused' : ''}`} aria-label="实时看板">
        <header className="rlb-head">
          <div className="rlb-head-main">
            <span className={`rlb-live-dot ${paused ? 'is-paused' : ''}`} aria-hidden="true" />
            <div className="rlb-head-text">
              <div className="rlb-title-row">
                <h3 className="rlb-title">实时看板</h3>
                <span className={`rlb-state-pill ${paused ? 'is-paused' : ''}`}>{paused ? '已暂停' : '实时'}</span>
              </div>
              <p className="rlb-subtitle">
                最近 {data.windowSeconds} 秒 · 每 {Math.round(intervalMs / 1000)} 秒刷新 · 更新于 {data.generatedAt}
                {error !== '' ? <span className="rlb-subtitle-error"> · 刷新失败：{error}</span> : null}
              </p>
            </div>
          </div>
          <div className="rlb-head-actions">
            <span className="rlb-head-meta">{summary.activeRoutes} 条活跃路由</span>
            <button type="button" className="rlb-btn" onClick={() => void load()}>
              立即刷新
            </button>
            <button type="button" className="rlb-btn" onClick={togglePaused}>
              {paused ? '继续实时' : '暂停刷新'}
            </button>
          </div>
        </header>

        <div className="rlb-pulse">
          <div className="rlb-pulse-head">
            <div>
              <div className="rlb-kicker">实时吞吐</div>
              <div className="rlb-big">
                {summary.rpm}
                <span>RPM</span>
              </div>
            </div>
            <div className="rlb-facts rlm-board-facts">
              <div className="rlb-fact">
                <span>成功率</span>
                <strong>{summary.successRateText}</strong>
              </div>
              <div className="rlb-fact">
                <span>P50 延迟</span>
                <strong>{summary.p50LatencyText ?? '—'}</strong>
              </div>
              <div className="rlb-fact">
                <span>P95 延迟</span>
                <strong>{summary.p95LatencyText}</strong>
              </div>
              <div className="rlb-fact">
                <span>P99 延迟</span>
                <strong>{summary.p99LatencyText ?? '—'}</strong>
              </div>
            </div>
          </div>

          <div className="rlb-chart">
            <div className="rlb-chart-meta">
              <span>吞吐趋势 · 每 5 秒</span>
              <span>峰值 {peak} 次 / 5s</span>
            </div>
            <svg
              className="rlb-chart-svg rlm-board-chart"
              viewBox={`0 0 ${chartWidth} ${chartHeight}`}
              preserveAspectRatio="none"
              role="img"
              aria-label={`最近 ${data.windowSeconds} 秒吞吐趋势`}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="currentColor" stopOpacity="0.02" />
                </linearGradient>
              </defs>
              {[0.33, 0.66].map((ratio) => {
                const y = topPad + (chartHeight - topPad - bottomPad) * ratio
                return (
                  <line
                    key={ratio}
                    x1="0"
                    x2={chartWidth}
                    y1={y}
                    y2={y}
                    className="rlb-chart-grid"
                    vectorEffect="non-scaling-stroke"
                  />
                )
              })}
              <path d={areaPath} fill={`url(#${gradientId})`} className="rlb-chart-area" />
              <path
                d={linePath}
                fill="none"
                className="rlb-chart-line"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
              {points.map((point) =>
                point.bucket.errors > 0 ? (
                  <circle
                    key={`err-${point.bucket.time}`}
                    cx={point.x}
                    cy={point.y}
                    r="3.2"
                    className="rlb-chart-error"
                    vectorEffect="non-scaling-stroke"
                  />
                ) : null
              )}
              {points.length > 0 ? (
                <circle
                  cx={points[points.length - 1]!.x}
                  cy={points[points.length - 1]!.y}
                  r="4.5"
                  className="rlb-chart-last"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
            </svg>
            <div className="rlb-chart-axis">
              <span>-{data.windowSeconds}s</span>
              <span>现在</span>
            </div>
          </div>
        </div>
      </section>

      <section className="rlm-section" aria-label="路由执行状态">
        <header className="rlm-section-head">
          <div>
            <h3 className="rlm-section-title">路由执行状态</h3>
            <p className="rlm-section-desc">实时展示运行中路由的健康状态、决策规则、承载模型、吞吐与延迟。</p>
          </div>
          <span className="rlm-section-meta">{routes.length} 条路由</span>
        </header>
        {routes.length === 0 ? (
          <div className="rlm-empty">暂无运行中的路由</div>
        ) : (
          <div className="rlm-table-wrap">
            <table className="rlm-table">
              <thead>
                <tr>
                  <th>路由</th>
                  <th>执行状态</th>
                  <th>路由组 / 决策规则</th>
                  <th>承载模型</th>
                  <th className="is-right">实时吞吐</th>
                  <th className="is-right">成功率</th>
                  <th className="is-right">P95 延迟</th>
                  <th className="is-right">Failover</th>
                  <th className="is-center">操作</th>
                </tr>
              </thead>
              <tbody>
                {routes.map((route) => (
                  <tr key={route.code}>
                    <td>
                      <div className="rlm-cell-main">{route.name}</div>
                      <div className="rlm-cell-sub is-mono">{route.code}</div>
                    </td>
                    <td>
                      <div className="rlm-health">
                        <span className={`rlm-health-dot is-${route.health}`} aria-hidden="true" />
                        <span>{route.healthLabel}</span>
                      </div>
                      <div className="rlm-cell-sub">{route.healthSummary}</div>
                    </td>
                    <td>
                      <div className="rlm-cell-main">{route.routeGroupName}</div>
                      <div className="rlm-cell-sub">{route.strategySummary}</div>
                    </td>
                    <td>
                      <div className="rlm-cell-main">
                        {route.primaryProvider} · {route.primaryModel}
                      </div>
                      <div className="rlm-cell-sub">
                        {route.models.length} 个模型 · {route.models.filter((model) => model.statusLabel === '启用').length} 启用
                      </div>
                    </td>
                    <td className="is-right">
                      <div className="rlm-cell-main is-num">{route.rpm} RPM</div>
                      <div className="rlm-cell-sub">占比 {route.sharePercent}%</div>
                    </td>
                    <td className="is-right">
                      <div className="rlm-cell-main is-num">{route.successRateText}</div>
                    </td>
                    <td className="is-right">
                      <div className="rlm-cell-main is-num">{route.p95LatencyText}</div>
                      <div className="rlm-cell-sub">P50 {route.p50LatencyText ?? '—'} · P99 {route.p99LatencyText ?? '—'}</div>
                    </td>
                    <td className="is-right">
                      <div className="rlm-cell-main is-num">{route.failoverCount}</div>
                      <div className="rlm-cell-sub">切换次数</div>
                    </td>
                    <td className="is-center">
                      <button type="button" className="rlm-link" onClick={() => openRules(route)}>
                        查看规则
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rlm-section" aria-label="实时流水">
        <header className="rlm-section-head">
          <div>
            <h3 className="rlm-section-title">实时流水</h3>
            <p className="rlm-section-desc">展示最新路由执行记录；点击「查看详情」查看执行链路、决策规则与模型切换信息。</p>
          </div>
          <span className="rlm-section-meta">共 {visibleEvents.length} 条</span>
        </header>
        <div className="rlm-filterbar">
          <div className="rlm-filter-pills" role="tablist" aria-label="流水时间范围">
            {streamRanges.map((range) => (
              <button
                key={range.value}
                type="button"
                role="tab"
                aria-selected={streamRange === range.value}
                className={`rlm-pill ${streamRange === range.value ? 'is-active' : ''}`}
                onClick={() => selectStreamRange(range.value)}
              >
                <span>{range.label}</span>
                {range.countText !== '' ? <span className="rlm-pill-count">{range.countText}</span> : null}
              </button>
            ))}
          </div>
          <div className="rlm-filter-toggle" role="group" aria-label="按执行结果筛选">
            {OUTCOME_FILTERS.map((filter) => (
              <button
                key={filter.value}
                type="button"
                aria-pressed={outcomeFilter === filter.value}
                className={`rlm-pill ${outcomeFilter === filter.value ? 'is-active' : ''}`}
                onClick={() => setOutcomeFilter(filter.value)}
              >
                {filter.label}
              </button>
            ))}
          </div>
        </div>
        {visibleEvents.length === 0 ? (
          <div className="rlm-empty">当前筛选条件下暂无实时流水</div>
        ) : (
          <div className="rlm-table-wrap">
            <table className="rlm-table rlm-stream-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>结果</th>
                  <th>路由 / 入口</th>
                  <th>命中模型</th>
                  <th>决策规则</th>
                  <th className="is-right">延迟</th>
                  <th className="is-center">操作</th>
                </tr>
              </thead>
              <tbody>
                {visibleEvents.map((event) => (
                  <tr key={event.id}>
                    <td>
                      <span className="rlm-cell-main is-mono is-num">{event.time}</span>
                    </td>
                    <td>
                      <span className={`rlm-outcome ${outcomeClass(event.outcome)}`}>{event.outcomeLabel}</span>
                    </td>
                    <td>
                      <div className="rlm-cell-main">{event.routeName}</div>
                      <div className="rlm-cell-sub">
                        {event.routeGroupName} · {event.gatewayEntrance}
                      </div>
                    </td>
                    <td>
                      <div className="rlm-cell-main">{event.modelName}</div>
                      <div className="rlm-cell-sub">
                        {event.providerName} · HTTP {event.httpStatus}
                      </div>
                    </td>
                    <td>
                      <div className="rlm-cell-main">{event.ruleName}</div>
                      <div className="rlm-cell-sub">{event.ruleSummary}</div>
                    </td>
                    <td className="is-right">
                      <div className="rlm-cell-main is-num">{event.latencyText}</div>
                      <div className="rlm-cell-sub">TTFT {event.ttftText}</div>
                    </td>
                    <td className="is-center">
                      <button type="button" className="rlm-link" onClick={() => openEventDetail(event)}>
                        查看详情
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {drawer !== null ? (
        <div
          className="rlm-drawer-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDrawer(null)
          }}
        >
          <aside className="rlm-drawer" role="dialog" aria-modal="true" aria-label={drawerTitle}>
            <header className="rlm-drawer-head">
              <div>
                <h3 className="rlm-drawer-title">{drawerTitle}</h3>
                <p className="rlm-drawer-sub">
                  {drawer.type === 'event'
                    ? `${drawer.event.routeName} · ${drawer.event.modelName} · ${drawer.event.time}`
                    : `${drawer.route.name} · ${drawer.route.routeGroupName}`}
                </p>
              </div>
              <button type="button" className="rlm-drawer-close" aria-label="关闭" onClick={() => setDrawer(null)}>
                <CloseIcon />
              </button>
            </header>

            <div className="rlm-drawer-body">
              {drawer.type === 'event' ? (
                <>
                  <div className="rlm-detail-hero">
                    <div className="rlm-detail-hero-top">
                      <span className={`rlm-outcome ${outcomeClass(drawer.event.outcome)}`}>{drawer.event.outcomeLabel}</span>
                      <span className="rlm-detail-hero-route">
                        {drawer.event.routeName} → {drawer.event.modelName}
                      </span>
                    </div>
                    <p className="rlm-detail-hero-summary">{drawer.event.summary}</p>
                  </div>

                  <section className="rlm-drawer-section">
                    <h4 className="rlm-drawer-section-title">基本信息</h4>
                    <dl className="rlm-detail-grid">
                      <div>
                        <dt>事件 ID</dt>
                        <dd className="is-mono">{drawer.event.id}</dd>
                      </div>
                      <div>
                        <dt>发生时间</dt>
                        <dd>{drawer.event.time}</dd>
                      </div>
                      <div>
                        <dt>入口网关</dt>
                        <dd>{drawer.event.gatewayEntrance}</dd>
                      </div>
                      <div>
                        <dt>路由组</dt>
                        <dd>{drawer.event.routeGroupName}</dd>
                      </div>
                      <div>
                        <dt>路由</dt>
                        <dd>{drawer.event.routeName}（{drawer.event.routeCode}）</dd>
                      </div>
                      <div>
                        <dt>命中模型</dt>
                        <dd>{drawer.event.modelName}</dd>
                      </div>
                      <div>
                        <dt>供应商</dt>
                        <dd>{drawer.event.providerName}</dd>
                      </div>
                      <div>
                        <dt>HTTP 状态 / 延迟</dt>
                        <dd>
                          {drawer.event.httpStatus} · {drawer.event.latencyText} · TTFT {drawer.event.ttftText}
                        </dd>
                      </div>
                      <div>
                        <dt>切换结果</dt>
                        <dd>{drawer.event.fallbackLabel}</dd>
                      </div>
                    </dl>
                  </section>

                  <section className="rlm-drawer-section">
                    <h4 className="rlm-drawer-section-title">执行链路</h4>
                    <ol className="rlm-steps">
                      {drawer.event.steps.map((step, index) => (
                        <li key={step}>
                          <span className="rlm-step-index">{index + 1}</span>
                          <span>{step}</span>
                        </li>
                      ))}
                    </ol>
                  </section>

                  <section className="rlm-drawer-section">
                    <h4 className="rlm-drawer-section-title">决策规则</h4>
                    <div className="rlm-rule-box">
                      <div className="rlm-rule-row">
                        <span>规则名称</span>
                        <strong>{drawer.event.ruleName}</strong>
                      </div>
                      <div className="rlm-rule-row">
                        <span>规则编码</span>
                        <strong className="is-mono">{drawer.event.ruleCode}</strong>
                      </div>
                      <div className="rlm-rule-row">
                        <span>命中说明</span>
                        <strong>{drawer.event.ruleSummary}</strong>
                      </div>
                      <div className="rlm-rule-row">
                        <span>规则详情</span>
                        <strong>{drawer.event.ruleDetail}</strong>
                      </div>
                    </div>
                    {drawerRoute !== null ? (
                      <button
                        type="button"
                        className="rlb-btn rlm-rule-link"
                        onClick={() => setDrawer({ type: 'rules', route: drawerRoute })}
                      >
                        查看该路由全部决策规则
                      </button>
                    ) : null}
                  </section>
                </>
              ) : (
                <>
                  <div className="rlm-detail-hero">
                    <div className="rlm-detail-hero-top">
                      <span className={`rlm-health-dot is-${drawer.route.health}`} aria-hidden="true" />
                      <span className="rlm-detail-hero-route">
                        {drawer.route.name} · {drawer.route.strategyLabel}
                      </span>
                    </div>
                    <p className="rlm-detail-hero-summary">{drawer.route.strategySummary}</p>
                  </div>

                  <section className="rlm-drawer-section">
                    <h4 className="rlm-drawer-section-title">规则适用范围</h4>
                    <dl className="rlm-detail-grid">
                      <div>
                        <dt>路由组</dt>
                        <dd>{drawer.route.routeGroupName}</dd>
                      </div>
                      <div>
                        <dt>路由</dt>
                        <dd>{drawer.route.name}（{drawer.route.code}）</dd>
                      </div>
                      <div>
                        <dt>策略类型</dt>
                        <dd>{drawer.route.strategyLabel}（{drawer.route.strategy}）</dd>
                      </div>
                      <div>
                        <dt>当前状态</dt>
                        <dd>{drawer.route.healthLabel}</dd>
                      </div>
                    </dl>
                  </section>

                  <section className="rlm-drawer-section">
                    <h4 className="rlm-drawer-section-title">决策规则明细</h4>
                    <ol className="rlm-steps rlm-rule-steps">
                      {drawer.route.decisionRules.map((rule) => (
                        <li key={rule}>
                          <span className="rlm-step-index" aria-hidden="true">
                            •
                          </span>
                          <span>{rule}</span>
                        </li>
                      ))}
                    </ol>
                  </section>

                  <section className="rlm-drawer-section">
                    <h4 className="rlm-drawer-section-title">模型成员与分流权重</h4>
                    <div className="rlm-table-wrap">
                      <table className="rlm-table rlm-table-compact">
                        <thead>
                          <tr>
                            <th>模型</th>
                            <th>供应商</th>
                            <th>成员角色</th>
                            <th className="is-right">权重</th>
                            <th>状态</th>
                          </tr>
                        </thead>
                        <tbody>
                          {drawer.route.models.map((model) => (
                            <tr key={model.modelCode}>
                              <td>
                                <div className="rlm-cell-main">{model.modelName}</div>
                                <div className="rlm-cell-sub is-mono">{model.modelCode}</div>
                              </td>
                              <td>{model.providerName}</td>
                              <td>
                                <div className="rlm-cell-main">{model.roleLabel}</div>
                                <div className="rlm-cell-sub">{model.priority}</div>
                              </td>
                              <td className="is-right">{model.weight}%</td>
                              <td>{model.statusLabel}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>
              )}
            </div>

            <footer className="rlm-drawer-foot">
              <button type="button" className="rlb-btn" onClick={() => setDrawer(null)}>
                关闭
              </button>
            </footer>
          </aside>
        </div>
      ) : null}
    </div>
  )
}
