import React, { useCallback, useEffect, useState } from 'react'
import { csrfFetch } from '../http.js'

interface Envelope<T> {
  success?: boolean
  data?: T
  message?: string
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await csrfFetch(url, {
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    ...init
  })
  const payload = (await response.json().catch(() => ({}))) as Envelope<T>
  if (!response.ok || payload.success === false) {
    throw new Error(payload.message ?? `请求失败（HTTP ${response.status}）`)
  }
  return payload.data as T
}

interface AlertRule {
  alertRuleId: string
  name: string
  metric: string
  operator: string
  threshold: string
  windowSeconds: number
  dimension: Record<string, unknown> | null
  severity: string
  enabled: boolean
  notifyChannels: Array<Record<string, unknown>> | null
  createdBy: string
  updatedBy: string
  createdAt: string
  updatedAt: string
}

interface AlertEvent {
  alertEventId: string
  alertRuleId: string
  fingerprint: string
  status: string
  value: string
  threshold: string
  dimension: Record<string, unknown> | null
  startedAt: string
  resolvedAt: string | null
  lastEvaluatedAt: string | null
  summary: string | null
  notifyState: Record<string, unknown> | null
}

interface AlertEventPage {
  items: AlertEvent[]
  total: number
  page: number
  pageSize: number
}

interface RuleForm {
  name: string
  metric: string
  operator: string
  threshold: string
  windowSeconds: string
  severity: string
  enabled: boolean
  dimensionText: string
  notifyLog: boolean
  notifyWebhook: string
}

const METRICS = [
  { value: 'ERROR_RATE', label: '错误率（%）' },
  { value: 'FAILOVER_RATE', label: '失败转移率（%）' },
  { value: 'AVG_LATENCY_MS', label: '平均延迟（ms）' },
  { value: 'P95_LATENCY_MS', label: 'P95 延迟（ms）' },
  { value: 'REQUESTS', label: '请求数' },
  { value: 'TOTAL_TOKENS', label: 'Token 总数' },
  { value: 'COST', label: '成本金额' }
]
const METRIC_LABELS: Record<string, string> = Object.fromEntries(METRICS.map((item) => [item.value, item.label]))
const OPERATORS = ['gt', 'gte', 'lt', 'lte', 'eq', 'ne']
const OPERATOR_LABELS: Record<string, string> = {
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
  eq: '=',
  ne: '≠'
}

const EMPTY_FORM: RuleForm = {
  name: '',
  metric: 'ERROR_RATE',
  operator: 'gt',
  threshold: '5',
  windowSeconds: '300',
  severity: 'WARNING',
  enabled: true,
  dimensionText: '',
  notifyLog: true,
  notifyWebhook: ''
}

function formOfRule(rule: AlertRule): RuleForm {
  const channels = Array.isArray(rule.notifyChannels) ? rule.notifyChannels : []
  const webhook = channels.find((channel) => {
    const type = String(channel.type ?? channel.channel ?? channel.kind ?? '').toLowerCase()
    return type === 'webhook' || type === 'http'
  })
  const notifyLog = channels.some((channel) => {
    const type = String(channel.type ?? channel.channel ?? channel.kind ?? '').toLowerCase()
    return type === 'log' || type === 'logger'
  })
  return {
    name: rule.name,
    metric: rule.metric,
    operator: rule.operator,
    threshold: rule.threshold,
    windowSeconds: String(rule.windowSeconds),
    severity: rule.severity,
    enabled: rule.enabled,
    dimensionText: rule.dimension === null ? '' : JSON.stringify(rule.dimension, null, 2),
    notifyLog: channels.length === 0 ? true : notifyLog,
    notifyWebhook: typeof webhook?.url === 'string' ? webhook.url : ''
  }
}

function notifySummary(event: AlertEvent): string {
  if (event.notifyState === null || typeof event.notifyState !== 'object') return '—'
  const state = event.notifyState as Record<string, unknown>
  const firing = state.firing as Record<string, unknown> | undefined
  const resolved = state.resolved as Record<string, unknown> | undefined
  const parts: string[] = []
  if (firing && typeof firing.status === 'string') parts.push(`触发通知 ${firing.status}`)
  if (resolved && typeof resolved.status === 'string') parts.push(`恢复通知 ${resolved.status}`)
  return parts.length > 0 ? parts.join(' · ') : '已记录'
}

/** Alert rules + events center backed by real nm_alert_rule / nm_alert_event services. */
export function AlertCenter() {
  const [rules, setRules] = useState<AlertRule[]>([])
  const [events, setEvents] = useState<AlertEventPage>({ items: [], total: 0, page: 1, pageSize: 20 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')

  const [eventStatus, setEventStatus] = useState('')
  const [eventRuleId, setEventRuleId] = useState('')
  const [eventPage, setEventPage] = useState(1)

  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<RuleForm>(EMPTY_FORM)
  const [formError, setFormError] = useState('')

  const loadRules = useCallback(async (): Promise<void> => {
    try {
      const payload = await requestJson<{ items: AlertRule[]; total: number }>('/api/d/alert-rules')
      setRules(payload.items ?? [])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [])

  const loadEvents = useCallback(async (): Promise<void> => {
    const query = new URLSearchParams({ page: String(eventPage), pageSize: '20' })
    if (eventStatus !== '') query.set('status', eventStatus)
    if (eventRuleId !== '') query.set('ruleId', eventRuleId)
    try {
      const payload = await requestJson<AlertEventPage>(`/api/d/alert-events?${query.toString()}`)
      setEvents(payload)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [eventPage, eventRuleId, eventStatus])

  useEffect(() => {
    let active = true
    void Promise.all([loadRules(), loadEvents()]).finally(() => {
      if (active) setLoading(false)
    })
    return () => {
      active = false
    }
  }, [loadRules, loadEvents])

  const reload = async (): Promise<void> => {
    await Promise.all([loadRules(), loadEvents()])
  }

  const openCreate = (): void => {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setFormError('')
    setNotice('')
    setFormOpen(true)
  }

  const openEdit = (rule: AlertRule): void => {
    setEditingId(rule.alertRuleId)
    setForm(formOfRule(rule))
    setFormError('')
    setNotice('')
    setFormOpen(true)
  }

  const submitRule = async (): Promise<void> => {
    setBusy('save')
    setFormError('')
    setNotice('')
    try {
      let dimension: Record<string, unknown> | null = null
      if (form.dimensionText.trim() !== '') {
        const parsed = JSON.parse(form.dimensionText) as unknown
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('维度过滤必须是 JSON 对象，例如 {"clientCode":"demo-gw"}')
        }
        dimension = parsed as Record<string, unknown>
      }
      const notifyChannels: Array<Record<string, unknown>> = []
      if (form.notifyLog) notifyChannels.push({ type: 'log' })
      if (form.notifyWebhook.trim() !== '') {
        notifyChannels.push({ type: 'webhook', url: form.notifyWebhook.trim() })
      }
      const body = {
        name: form.name.trim(),
        metric: form.metric,
        operator: form.operator,
        threshold: form.threshold.trim(),
        windowSeconds: Number(form.windowSeconds),
        severity: form.severity,
        enabled: form.enabled,
        dimension,
        notifyChannels
      }
      if (editingId === null) {
        await requestJson<AlertRule>('/api/d/alert-rules', { method: 'POST', body: JSON.stringify(body) })
        setNotice('告警规则已创建')
      } else {
        await requestJson<AlertRule>(`/api/d/alert-rules/${encodeURIComponent(editingId)}`, {
          method: 'PUT',
          body: JSON.stringify(body)
        })
        setNotice('告警规则已更新')
      }
      setFormOpen(false)
      setEditingId(null)
      await reload()
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const toggleRule = async (rule: AlertRule): Promise<void> => {
    setBusy(`toggle:${rule.alertRuleId}`)
    setError('')
    setNotice('')
    try {
      await requestJson<AlertRule>(`/api/d/alert-rules/${encodeURIComponent(rule.alertRuleId)}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: !rule.enabled })
      })
      setNotice(`规则「${rule.name}」已${rule.enabled ? '停用' : '启用'}`)
      await reload()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const deleteRule = async (rule: AlertRule): Promise<void> => {
    if (!window.confirm(`确认删除告警规则「${rule.name}」？`)) return
    setBusy(`delete:${rule.alertRuleId}`)
    setError('')
    setNotice('')
    try {
      await requestJson<{ ok: true }>(`/api/d/alert-rules/${encodeURIComponent(rule.alertRuleId)}`, {
        method: 'DELETE'
      })
      setNotice(`规则「${rule.name}」已删除`)
      await reload()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const evaluate = async (): Promise<void> => {
    setBusy('evaluate')
    setError('')
    setNotice('')
    try {
      const result = await requestJson<{ evaluated: number; firing: unknown[]; resolved: unknown[] }>(
        '/api/d/alert-evaluate',
        { method: 'POST', body: JSON.stringify({}) }
      )
      setNotice(
        `评估完成：评估 ${result.evaluated} 条规则，触发 ${result.firing.length} 条事件，恢复 ${result.resolved.length} 条事件`
      )
      await reload()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const totalPages = Math.max(1, Math.ceil(events.total / Math.max(1, events.pageSize)))

  if (loading) return <div className="pb-state">加载告警中心…</div>

  return (
    <div className="pb-page">
      <div className="pb-toolbar">
        <div className="pb-sub">
          告警规则保存于 nm_alert_rule，评估结果与通知状态保存于 nm_alert_event；评估基于真实请求日志窗口计算。
        </div>
        <div className="pb-actions">
          <button type="button" className="pb-btn" onClick={() => void evaluate()} disabled={busy !== ''}>
            {busy === 'evaluate' ? '评估中…' : '立即评估'}
          </button>
          <button type="button" className="pb-btn is-primary" onClick={openCreate}>
            + 新建告警规则
          </button>
        </div>
      </div>

      {error !== '' ? <div className="pb-state is-error">{error}</div> : null}
      {notice !== '' ? <div className="pb-state is-ok">{notice}</div> : null}

      {formOpen ? (
        <div className="pb-editor">
          <div className="pb-head">
            <div>
              <div className="pb-title">{editingId === null ? '新建告警规则' : '编辑告警规则'}</div>
              <div className="pb-sub">窗口内按规则指标计算并与阈值比较；触发/恢复时按通知通道投递。</div>
            </div>
            <button type="button" className="pb-btn" onClick={() => setFormOpen(false)} disabled={busy !== ''}>
              取消
            </button>
          </div>
          <div className="pb-form-grid">
            <label className="pb-field">
              <span>规则名称</span>
              <input
                className="pb-input"
                value={form.name}
                placeholder="例如 错误率过高"
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </label>
            <label className="pb-field">
              <span>监控指标</span>
              <select
                className="pb-input"
                value={form.metric}
                onChange={(event) => setForm({ ...form, metric: event.target.value })}
              >
                {METRICS.map((metric) => (
                  <option key={metric.value} value={metric.value}>
                    {metric.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="pb-field">
              <span>比较运算</span>
              <select
                className="pb-input"
                value={form.operator}
                onChange={(event) => setForm({ ...form, operator: event.target.value })}
              >
                {OPERATORS.map((operator) => (
                  <option key={operator} value={operator}>
                    {operator}（{OPERATOR_LABELS[operator]}）
                  </option>
                ))}
              </select>
            </label>
            <label className="pb-field">
              <span>阈值</span>
              <input
                className="pb-input"
                value={form.threshold}
                onChange={(event) => setForm({ ...form, threshold: event.target.value })}
              />
            </label>
            <label className="pb-field">
              <span>窗口（秒）</span>
              <input
                className="pb-input"
                type="number"
                min={10}
                value={form.windowSeconds}
                onChange={(event) => setForm({ ...form, windowSeconds: event.target.value })}
              />
            </label>
            <label className="pb-field">
              <span>严重级别</span>
              <select
                className="pb-input"
                value={form.severity}
                onChange={(event) => setForm({ ...form, severity: event.target.value })}
              >
                {['INFO', 'WARNING', 'CRITICAL'].map((severity) => (
                  <option key={severity} value={severity}>
                    {severity}
                  </option>
                ))}
              </select>
            </label>
            <label className="pb-field pb-field-check">
              <span>状态</span>
              <span className="sg-check">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(event) => setForm({ ...form, enabled: event.target.checked })}
                />
                启用
              </span>
            </label>
            <label className="pb-field">
              <span>维度过滤（JSON 对象，可留空）</span>
              <input
                className="pb-input"
                value={form.dimensionText}
                placeholder='例如 {"clientCode":"demo-gw"}'
                onChange={(event) => setForm({ ...form, dimensionText: event.target.value })}
              />
            </label>
          </div>
          <div className="pb-section-title">通知通道</div>
          <div className="pb-form-row">
            <label className="pb-check-label">
              <input
                type="checkbox"
                checked={form.notifyLog}
                onChange={(event) => setForm({ ...form, notifyLog: event.target.checked })}
              />
              站内日志通知（log）
            </label>
            <label className="pb-field pb-field-wide">
              <span>Webhook URL（可选，需通过出站 SSRF 策略）</span>
              <input
                className="pb-input"
                value={form.notifyWebhook}
                placeholder="https://hooks.example.com/alert"
                onChange={(event) => setForm({ ...form, notifyWebhook: event.target.value })}
              />
            </label>
          </div>
          {formError !== '' ? <div className="pb-state is-error">{formError}</div> : null}
          <div className="pb-actions">
            <button type="button" className="pb-btn" onClick={() => setFormOpen(false)} disabled={busy !== ''}>
              取消
            </button>
            <button type="button" className="pb-btn is-primary" onClick={() => void submitRule()} disabled={busy !== ''}>
              {busy === 'save' ? '保存中…' : '保存规则'}
            </button>
          </div>
        </div>
      ) : null}

      <div className="pb-section-title">告警规则（{rules.length}）</div>
      {rules.length === 0 ? (
        <div className="pb-empty">暂无告警规则。点击「新建告警规则」创建第一条规则。</div>
      ) : (
        <table className="pb-table">
          <thead>
            <tr>
              <th>名称</th>
              <th>指标</th>
              <th>条件</th>
              <th>窗口</th>
              <th>级别</th>
              <th>维度</th>
              <th>通知通道</th>
              <th>状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {rules.map((rule) => (
              <tr key={rule.alertRuleId}>
                <td>{rule.name}</td>
                <td>{METRIC_LABELS[rule.metric] ?? rule.metric}</td>
                <td>
                  {OPERATOR_LABELS[rule.operator] ?? rule.operator} {rule.threshold}
                </td>
                <td>{rule.windowSeconds}s</td>
                <td>{rule.severity}</td>
                <td>{rule.dimension ? JSON.stringify(rule.dimension) : '全部'}</td>
                <td>
                  {Array.isArray(rule.notifyChannels) && rule.notifyChannels.length > 0
                    ? rule.notifyChannels
                        .map((channel) => {
                          const type = String(channel.type ?? channel.channel ?? channel.kind ?? 'unknown')
                          return type === 'webhook' ? `webhook:${String(channel.url ?? '')}` : type
                        })
                        .join('、')
                    : '无'}
                </td>
                <td>
                  <span className={`pb-tag ${rule.enabled ? 'is-on' : 'is-off'}`}>
                    {rule.enabled ? '启用' : '停用'}
                  </span>
                </td>
                <td>
                  <div className="pb-actions">
                    <button type="button" className="pb-link" onClick={() => openEdit(rule)}>
                      编辑
                    </button>
                    <button
                      type="button"
                      className="pb-link"
                      disabled={busy !== ''}
                      onClick={() => void toggleRule(rule)}
                    >
                      {rule.enabled ? '停用' : '启用'}
                    </button>
                    <button
                      type="button"
                      className="pb-link is-danger"
                      disabled={busy !== ''}
                      onClick={() => void deleteRule(rule)}
                    >
                      删除
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="pb-section-head">
        <div className="pb-section-title">告警事件（{events.total}）</div>
        <div className="pb-actions">
          <select
            className="pb-input"
            value={eventStatus}
            onChange={(event) => {
              setEventStatus(event.target.value)
              setEventPage(1)
            }}
          >
            <option value="">全部状态</option>
            <option value="FIRING">FIRING</option>
            <option value="RESOLVED">RESOLVED</option>
          </select>
          <select
            className="pb-input"
            value={eventRuleId}
            onChange={(event) => {
              setEventRuleId(event.target.value)
              setEventPage(1)
            }}
          >
            <option value="">全部规则</option>
            {rules.map((rule) => (
              <option key={rule.alertRuleId} value={rule.alertRuleId}>
                {rule.name}
              </option>
            ))}
          </select>
          <button type="button" className="pb-btn" onClick={() => void loadEvents()}>
            刷新事件
          </button>
        </div>
      </div>
      {events.items.length === 0 ? (
        <div className="pb-empty">暂无告警事件。</div>
      ) : (
        <table className="pb-table">
          <thead>
            <tr>
              <th>状态</th>
              <th>摘要</th>
              <th>当前值 / 阈值</th>
              <th>维度</th>
              <th>开始时间</th>
              <th>恢复时间</th>
              <th>最近评估</th>
              <th>通知</th>
            </tr>
          </thead>
          <tbody>
            {events.items.map((event) => (
              <tr key={event.alertEventId}>
                <td>
                  <span className={`pb-tag ${event.status === 'FIRING' ? 'is-danger' : 'is-on'}`}>
                    {event.status}
                  </span>
                </td>
                <td>{event.summary ?? '—'}</td>
                <td>
                  {event.value} / {event.threshold}
                </td>
                <td>{event.dimension ? JSON.stringify(event.dimension) : '全部'}</td>
                <td>{event.startedAt.replace('T', ' ').slice(0, 19)}</td>
                <td>{event.resolvedAt === null ? '—' : event.resolvedAt.replace('T', ' ').slice(0, 19)}</td>
                <td>{event.lastEvaluatedAt === null ? '—' : event.lastEvaluatedAt.replace('T', ' ').slice(0, 19)}</td>
                <td>{notifySummary(event)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {events.total > events.pageSize ? (
        <div className="pb-actions">
          <button
            type="button"
            className="pb-btn"
            disabled={eventPage <= 1}
            onClick={() => setEventPage((page) => Math.max(1, page - 1))}
          >
            上一页
          </button>
          <span className="pb-sub">
            第 {events.page} / {totalPages} 页
          </span>
          <button
            type="button"
            className="pb-btn"
            disabled={eventPage >= totalPages}
            onClick={() => setEventPage((page) => Math.min(totalPages, page + 1))}
          >
            下一页
          </button>
        </div>
      ) : null}
    </div>
  )
}

interface ReconciliationItem {
  requestId: string
  expectedCost: string | null
  actualCost: string | null
  expectedBilled: string | null
  actualBilled: string | null
}

interface ReconciliationResult {
  checked: number
  unpriced: number
  mismatches: number
  items: ReconciliationItem[]
  totalCost: string
  totalBilled: string
  from: string | null
  to: string | null
}

function isoDate(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Cost reconciliation viewer backed by GET /api/d/cost-reconciliation. */
export function CostReconciliationCenter() {
  const [start, setStart] = useState(() => isoDate(new Date()))
  const [end, setEnd] = useState(() => isoDate(new Date()))
  const [result, setResult] = useState<ReconciliationResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError('')
    try {
      const query = new URLSearchParams()
      if (start !== '') query.set('start', start)
      if (end !== '') query.set('end', end)
      const payload = await requestJson<ReconciliationResult>(`/api/d/cost-reconciliation?${query.toString()}`)
      setResult(payload)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [start, end])

  useEffect(() => {
    void load()
  }, [])

  return (
    <div className="pb-page">
      <div className="pb-toolbar">
        <div className="pb-form-row">
          <label className="pb-field">
            <span>开始日期</span>
            <input className="pb-input" type="date" value={start} onChange={(event) => setStart(event.target.value)} />
          </label>
          <label className="pb-field">
            <span>结束日期</span>
            <input className="pb-input" type="date" value={end} onChange={(event) => setEnd(event.target.value)} />
          </label>
        </div>
        <div className="pb-actions">
          <button type="button" className="pb-btn is-primary" onClick={() => void load()} disabled={loading}>
            {loading ? '对账中…' : '重新对账'}
          </button>
        </div>
      </div>

      {error !== '' ? <div className="pb-state is-error">{error}</div> : null}
      {!loading && result !== null ? (
        <>
          <div className="pb-grid">
            <div className="pb-card">
              <div className="pb-card-label">已核对已定价请求</div>
              <div className="pb-card-value">{result.checked}</div>
            </div>
            <div className="pb-card">
              <div className="pb-card-label">未定价请求</div>
              <div className="pb-card-value">{result.unpriced}</div>
            </div>
            <div className="pb-card">
              <div className="pb-card-label">金额不一致</div>
              <div className="pb-card-value">{result.mismatches}</div>
            </div>
            <div className="pb-card">
              <div className="pb-card-label">总成本 / 总计费</div>
              <div className="pb-card-value">
                {result.totalCost} / {result.totalBilled}
              </div>
            </div>
          </div>
          <div className="pb-sub">
            对账范围：{result.from ?? '最早'} ~ {result.to ?? '最新'}（基于请求日志计费快照重新计算并与落库金额比对）
          </div>
          {result.items.length === 0 ? (
            <div className="pb-empty">未发现金额不一致的请求。</div>
          ) : (
            <table className="pb-table">
              <thead>
                <tr>
                  <th>Request ID</th>
                  <th>期望成本</th>
                  <th>实际成本</th>
                  <th>期望计费</th>
                  <th>实际计费</th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((item) => (
                  <tr key={item.requestId}>
                    <td>
                      <a className="pb-link" href={`/console/call-logs/${encodeURIComponent(item.requestId)}`}>
                        {item.requestId}
                      </a>
                    </td>
                    <td>{item.expectedCost ?? '—'}</td>
                    <td>{item.actualCost ?? '—'}</td>
                    <td>{item.expectedBilled ?? '—'}</td>
                    <td>{item.actualBilled ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      ) : loading ? (
        <div className="pb-state">对账计算中…</div>
      ) : null}
    </div>
  )
}
