import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { csrfFetch } from '../http.js'

interface PriceTier {
  upto: number | null
  input: string
  output: string
  cacheRead: string | null
  cacheWrite: string | null
}

interface PriceTimeRule {
  days: string[]
  start: string
  end: string
  multiplier: string
}

interface PriceBookVersion {
  priceBookId: string
  code: string
  name: string | null
  priceDomain: string
  purpose: string
  version: number
  status: string
  pricingUnit: 'CURRENCY' | 'CREDIT'
  currency: string
  effectiveAt: string | null
  tiers: PriceTier[]
  timeRules: PriceTimeRule[]
  note: string | null
  createdBy: string
  createdAt: string
  updatedAt: string
}

interface PriceBookDetail {
  code: string
  priceDomain: string
  purpose: string
  active: PriceBookVersion | null
  versions: PriceBookVersion[]
}

interface Envelope<T> {
  success?: boolean
  data?: T
  message?: string
}

interface TierDraft {
  upto: string
  input: string
  output: string
  cacheRead: string
  cacheWrite: string
}

interface TimeRuleDraft {
  days: string[]
  start: string
  end: string
  multiplier: string
}

interface EditorState {
  mode: 'create' | 'version'
  code: string
  name: string
  purpose: 'COST' | 'SELL'
  pricingUnit: 'CURRENCY' | 'CREDIT'
  currency: string
  effectiveAt: string
  note: string
  tiers: TierDraft[]
  timeRules: TimeRuleDraft[]
}

const ALL_DAYS = [
  { value: 'MON', label: '周一' },
  { value: 'TUE', label: '周二' },
  { value: 'WED', label: '周三' },
  { value: 'THU', label: '周四' },
  { value: 'FRI', label: '周五' },
  { value: 'SAT', label: '周六' },
  { value: 'SUN', label: '周日' }
]
const DAY_LABELS: Record<string, string> = Object.fromEntries(ALL_DAYS.map((day) => [day.value, day.label]))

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

function daysText(days: string[]): string {
  const normalized = days.map((day) => day.toUpperCase())
  if (normalized.length === 0 || normalized.length === 7) return '每天'
  return ALL_DAYS.filter((day) => normalized.includes(day.value))
    .map((day) => day.label)
    .join('、')
}

function draftTier(tier: PriceTier): TierDraft {
  return {
    upto: tier.upto === null ? '' : String(tier.upto),
    input: tier.input,
    output: tier.output,
    cacheRead: tier.cacheRead ?? '',
    cacheWrite: tier.cacheWrite ?? ''
  }
}

function draftRule(rule: PriceTimeRule): TimeRuleDraft {
  return {
    days: [...rule.days].map((day) => day.toUpperCase()),
    start: rule.start,
    end: rule.end,
    multiplier: rule.multiplier
  }
}

function emptyTier(pricingUnit: 'CURRENCY' | 'CREDIT' = 'CURRENCY'): TierDraft {
  return pricingUnit === 'CREDIT'
    ? { upto: '', input: '1000', output: '200', cacheRead: '', cacheWrite: '' }
    : { upto: '', input: '0', output: '0', cacheRead: '', cacheWrite: '' }
}

function emptyRule(): TimeRuleDraft {
  return { days: [], start: '00:00', end: '06:00', multiplier: '1' }
}

function buildEditorFromVersion(version: PriceBookVersion | null, code: string, purpose: 'COST' | 'SELL'): EditorState {
  return {
    mode: 'version',
    code,
    name: version?.name ?? code,
    purpose: version?.purpose === 'SELL' ? 'SELL' : purpose,
    pricingUnit: version?.pricingUnit === 'CREDIT' ? 'CREDIT' : 'CURRENCY',
    currency: version?.currency ?? 'USD',
    effectiveAt: '',
    note: '',
    tiers: version && version.tiers.length > 0 ? version.tiers.map(draftTier) : [emptyTier()],
    timeRules: (version?.timeRules ?? []).map(draftRule)
  }
}

function parseTiers(drafts: TierDraft[]): PriceTier[] {
  return drafts.map((draft, index) => {
    const upto = draft.upto.trim()
    const cacheRead = draft.cacheRead.trim()
    const cacheWrite = draft.cacheWrite.trim()
    return {
      upto: upto === '' ? null : Number(upto),
      input: draft.input.trim() === '' ? '0' : draft.input.trim(),
      output: draft.output.trim() === '' ? '0' : draft.output.trim(),
      cacheRead: cacheRead === '' ? null : cacheRead,
      cacheWrite: cacheWrite === '' ? null : cacheWrite
    }
  })
}

function parseRules(drafts: TimeRuleDraft[]): PriceTimeRule[] {
  return drafts.map((draft) => ({
    days: draft.days,
    start: draft.start,
    end: draft.end,
    multiplier: draft.multiplier.trim() === '' ? '1' : draft.multiplier.trim()
  }))
}

function TiersTable({ tiers, currency, pricingUnit }: { tiers: PriceTier[]; currency: string; pricingUnit: 'CURRENCY' | 'CREDIT' }) {
  if (tiers.length === 0) return <div className="pb-empty">未配置价格档位。</div>
  return (
    <table className="pb-table">
      <thead>
        <tr>
          <th>UPTO</th>
          <th>{pricingUnit === 'CREDIT' ? 'INPUT（Token/积分）' : `INPUT (${currency}/1M)`}</th>
          <th>{pricingUnit === 'CREDIT' ? 'OUTPUT（Token/积分）' : `OUTPUT (${currency}/1M)`}</th>
          <th>{pricingUnit === 'CREDIT' ? 'CACHE READ（Token/积分）' : 'CACHE READ'}</th>
          <th>{pricingUnit === 'CREDIT' ? 'CACHE WRITE（Token/积分）' : 'CACHE WRITE'}</th>
        </tr>
      </thead>
      <tbody>
        {tiers.map((tier, index) => (
          <tr key={`${tier.upto ?? 'inf'}-${index}`}>
            <td>{tier.upto === null ? '∞' : tier.upto.toLocaleString('en-US')}</td>
            <td>{tier.input}</td>
            <td>{tier.output}</td>
            <td>{tier.cacheRead ?? '—'}</td>
            <td>{tier.cacheWrite ?? '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function TimeRulesTable({ rules }: { rules: PriceTimeRule[] }) {
  if (rules.length === 0) return <div className="pb-empty">未配置时段倍率。</div>
  return (
    <table className="pb-table">
      <thead>
        <tr>
          <th>适用日</th>
          <th>开始</th>
          <th>结束</th>
          <th>倍率</th>
        </tr>
      </thead>
      <tbody>
        {rules.map((rule, index) => (
          <tr key={`${rule.start}-${rule.end}-${index}`}>
            <td>{daysText(rule.days)}</td>
            <td>{rule.start}</td>
            <td>{rule.end}</td>
            <td>×{rule.multiplier}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Price book management page: COST/SELL books, versions, tiers, time rules and activation. */
export function PriceBookManager() {
  const [items, setItems] = useState<PriceBookVersion[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const [purposeFilter, setPurposeFilter] = useState<'ALL' | 'COST' | 'SELL'>('ALL')

  const [selectedCode, setSelectedCode] = useState<string>('')
  const [detail, setDetail] = useState<PriceBookDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null)

  const [editor, setEditor] = useState<EditorState | null>(null)
  const [editorError, setEditorError] = useState('')

  const load = useCallback(async (): Promise<void> => {
    try {
      const payload = await requestJson<{ items: PriceBookVersion[] }>('/api/d/price-books')
      const rows = payload.items ?? []
      setItems(rows)
      setError('')
      setSelectedCode((current) => {
        if (current !== '') return current
        const fromQuery = new URLSearchParams(window.location.search).get('code') ?? ''
        if (fromQuery !== '' && rows.some((item) => item.code === fromQuery)) return fromQuery
        return rows[0]?.code ?? ''
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const loadDetail = useCallback(async (code: string): Promise<void> => {
    if (code === '') {
      setDetail(null)
      return
    }
    setDetailLoading(true)
    try {
      const payload = await requestJson<PriceBookDetail>(`/api/d/price-books/${encodeURIComponent(code)}`)
      setDetail({
        ...payload,
        versions: [...payload.versions].sort((left, right) => right.version - left.version)
      })
      setError('')
    } catch (cause) {
      setDetail(null)
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    setSelectedVersion(null)
    void loadDetail(selectedCode)
  }, [selectedCode, loadDetail])

  const books = useMemo(() => {
    const grouped = new Map<string, PriceBookVersion[]>()
    for (const item of items) {
      const list = grouped.get(item.code) ?? []
      list.push(item)
      grouped.set(item.code, list)
    }
    return [...grouped.entries()]
      .map(([code, versions]) => {
        const sorted = [...versions].sort((left, right) => right.version - left.version)
        const active = sorted.find((item) => item.status === 'ACTIVE') ?? null
        const latest = sorted[0]!
        return {
          code,
          name: latest.name ?? code,
          purpose: latest.purpose,
          pricingUnit: latest.pricingUnit,
          currency: latest.currency,
          active,
          latest,
          versions: sorted
        }
      })
      .filter((book) => purposeFilter === 'ALL' || book.purpose === purposeFilter)
      .sort((left, right) => left.code.localeCompare(right.code))
  }, [items, purposeFilter])

  const openCreate = (): void => {
    setEditor({
      mode: 'create',
      code: '',
      name: '',
      purpose: 'COST',
      pricingUnit: 'CURRENCY',
      currency: 'USD',
      effectiveAt: '',
      note: '',
      tiers: [emptyTier('CURRENCY')],
      timeRules: []
    })
    setEditorError('')
    setNotice('')
  }

  const openVersion = (): void => {
    if (!detail) return
    const source =
      detail.versions.find((version) => version.version === (selectedVersion ?? detail.active?.version)) ??
      detail.versions[0] ??
      null
    setEditor(buildEditorFromVersion(source, detail.code, detail.purpose === 'SELL' ? 'SELL' : 'COST'))
    setEditorError('')
    setNotice('')
  }

  const submitEditor = async (): Promise<void> => {
    if (!editor) return
    setBusy('editor')
    setEditorError('')
    setNotice('')
    try {
      const tiers = parseTiers(editor.tiers)
      const timeRules = parseRules(editor.timeRules)
      if (editor.mode === 'create') {
        const body = {
          code: editor.code.trim(),
          name: editor.name.trim() || editor.code.trim(),
          purpose: editor.purpose,
          pricingUnit: editor.pricingUnit,
          currency: editor.currency,
          ...(editor.effectiveAt !== '' ? { effectiveAt: editor.effectiveAt } : {}),
          note: editor.note.trim() || null,
          tiers,
          timeRules
        }
        await requestJson<PriceBookVersion>('/api/d/price-books', { method: 'POST', body: JSON.stringify(body) })
        const code = editor.code.trim()
        setEditor(null)
        setNotice(`价格方案 ${code} 已创建（DRAFT v1）`)
        await load()
        setSelectedCode(code)
      } else {
        const body = {
          name: editor.name.trim(),
          pricingUnit: editor.pricingUnit,
          currency: editor.currency,
          ...(editor.effectiveAt !== '' ? { effectiveAt: editor.effectiveAt } : {}),
          note: editor.note.trim() || null,
          tiers,
          timeRules
        }
        await requestJson<PriceBookVersion>(`/api/d/price-books/${encodeURIComponent(editor.code)}/versions`, {
          method: 'POST',
          body: JSON.stringify(body)
        })
        setEditor(null)
        setNotice(`已为 ${editor.code} 创建新的 DRAFT 版本`)
        await Promise.all([load(), loadDetail(editor.code)])
      }
    } catch (cause) {
      setEditorError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const activate = async (code: string, version: number): Promise<void> => {
    setBusy(`activate:${code}:${version}`)
    setError('')
    setNotice('')
    try {
      await requestJson<PriceBookVersion>(
        `/api/d/price-books/${encodeURIComponent(code)}/versions/${version}/activate`,
        { method: 'POST', body: JSON.stringify({}) }
      )
      setNotice(`${code} v${version} 已激活`)
      await Promise.all([load(), loadDetail(code)])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const archive = async (code: string, version: number): Promise<void> => {
    if (!window.confirm(`确认归档 ${code} v${version}？归档后不可再激活。`)) return
    setBusy(`archive:${code}:${version}`)
    setError('')
    setNotice('')
    try {
      await requestJson<PriceBookVersion>(
        `/api/d/price-books/${encodeURIComponent(code)}/versions/${version}/archive`,
        { method: 'POST', body: JSON.stringify({}) }
      )
      setNotice(`${code} v${version} 已归档`)
      await Promise.all([load(), loadDetail(code)])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const updateTier = (index: number, key: keyof TierDraft, value: string): void => {
    if (!editor) return
    setEditor({
      ...editor,
      tiers: editor.tiers.map((tier, i) => (i === index ? { ...tier, [key]: value } : tier))
    })
  }

  const updateRule = (index: number, patch: Partial<TimeRuleDraft>): void => {
    if (!editor) return
    setEditor({
      ...editor,
      timeRules: editor.timeRules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule))
    })
  }

  const versionView =
    detail?.versions.find((version) => version.version === (selectedVersion ?? detail.active?.version)) ??
    detail?.versions[0] ??
    null

  return (
    <div className="pb-page">
      <div className="pb-toolbar">
        <div className="pb-tabs">
          {(['ALL', 'COST', 'SELL'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={`pb-tab ${purposeFilter === value ? 'is-active' : ''}`}
              onClick={() => setPurposeFilter(value)}
            >
              {value === 'ALL' ? '全部方案' : value === 'COST' ? '成本方案（COST）' : '售价方案（SELL）'}
            </button>
          ))}
        </div>
        <div className="pb-actions">
          <button type="button" className="pb-btn" onClick={() => void Promise.all([load(), loadDetail(selectedCode)])}>
            刷新
          </button>
          <button type="button" className="pb-btn is-primary" onClick={openCreate}>
            + 新建价格方案
          </button>
        </div>
      </div>

      {error !== '' ? <div className="pb-state is-error">{error}</div> : null}
      {notice !== '' ? <div className="pb-state is-ok">{notice}</div> : null}

      {editor !== null ? (
        <div className="pb-editor">
          <div className="pb-head">
            <div>
              <div className="pb-title">
                {editor.mode === 'create' ? '新建价格方案' : `为 ${editor.code} 新建版本`}
              </div>
              <div className="pb-sub">
                {editor.mode === 'create'
                  ? '新建后会生成 DRAFT v1；需在详情中激活后才会参与模型计费。'
                  : '新版本保存为 DRAFT；激活后替代当前 ACTIVE 版本，历史版本自动归档。'}
              </div>
            </div>
            <button type="button" className="pb-btn" onClick={() => setEditor(null)} disabled={busy !== ''}>
              取消
            </button>
          </div>
          <div className="pb-form-grid">
            <label className="pb-field">
              <span>方案 Code</span>
              <input
                className="pb-input"
                value={editor.code}
                disabled={editor.mode === 'version'}
                placeholder="例如 cost-openai-gpt4o"
                onChange={(event) => setEditor({ ...editor, code: event.target.value })}
              />
            </label>
            <label className="pb-field">
              <span>名称</span>
              <input
                className="pb-input"
                value={editor.name}
                placeholder="展示名称"
                onChange={(event) => setEditor({ ...editor, name: event.target.value })}
              />
            </label>
            <label className="pb-field">
              <span>用途</span>
              <select
                className="pb-input"
                value={editor.purpose}
                disabled={editor.mode === 'version'}
                onChange={(event) => {
                  const purpose = event.target.value === 'SELL' ? 'SELL' : 'COST'
                  setEditor({
                    ...editor,
                    purpose,
                    ...(purpose === 'COST' ? { pricingUnit: 'CURRENCY' as const } : {})
                  })
                }}
              >
                <option value="COST">成本方案（COST，供应商模型引用）</option>
                <option value="SELL">售价方案（SELL，路由/成员引用）</option>
              </select>
            </label>
            <label className="pb-field">
              <span>计费单位</span>
              <select
                className="pb-input"
                value={editor.pricingUnit}
                disabled={editor.purpose === 'COST'}
                onChange={(event) =>
                  setEditor({
                    ...editor,
                    pricingUnit: event.target.value === 'CREDIT' ? 'CREDIT' : 'CURRENCY'
                  })
                }
              >
                <option value="CURRENCY">金额（币种 / 1M tokens）</option>
                <option value="CREDIT">积分（Token / 积分 换算）</option>
              </select>
            </label>
            <label className="pb-field">
              <span>{editor.pricingUnit === 'CREDIT' ? '参考币种（成本对照）' : '币种'}</span>
              <select
                className="pb-input"
                value={editor.currency}
                onChange={(event) => setEditor({ ...editor, currency: event.target.value })}
              >
                {['USD', 'CNY', 'EUR'].map((currency) => (
                  <option key={currency} value={currency}>
                    {currency}
                  </option>
                ))}
              </select>
            </label>
            <label className="pb-field">
              <span>生效日期（可选）</span>
              <input
                className="pb-input"
                type="date"
                value={editor.effectiveAt}
                onChange={(event) => setEditor({ ...editor, effectiveAt: event.target.value })}
              />
            </label>
            <label className="pb-field">
              <span>备注</span>
              <input
                className="pb-input"
                value={editor.note}
                placeholder="可选说明"
                onChange={(event) => setEditor({ ...editor, note: event.target.value })}
              />
            </label>
          </div>

          <div className="pb-section-head">
            <div className="pb-section-title">
              {editor.pricingUnit === 'CREDIT'
                ? '积分档位（每 1 积分可兑换的 Token 数；按输入 tokens 命中档位，最后一行 upto 留空表示 ∞）'
                : '价格档位（币种/1M tokens，按 input tokens 分档；最后一行 upto 留空表示 ∞）'}
            </div>
            <button
              type="button"
              className="pb-btn"
              onClick={() => setEditor({ ...editor, tiers: [...editor.tiers, emptyTier(editor.pricingUnit)] })}
            >
              + 添加档位
            </button>
          </div>
          <table className="pb-table">
            <thead>
              <tr>
                <th>UPTO（留空=∞）</th>
                <th>{editor.pricingUnit === 'CREDIT' ? '输入 Token / 积分' : 'INPUT'}</th>
                <th>{editor.pricingUnit === 'CREDIT' ? '输出 Token / 积分' : 'OUTPUT'}</th>
                <th>{editor.pricingUnit === 'CREDIT' ? '缓存读 Token / 积分' : 'CACHE READ'}</th>
                <th>{editor.pricingUnit === 'CREDIT' ? '缓存写 Token / 积分' : 'CACHE WRITE'}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {editor.tiers.map((tier, index) => (
                <tr key={index}>
                  <td>
                    <input
                      className="pb-input"
                      inputMode="numeric"
                      value={tier.upto}
                      placeholder="∞"
                      onChange={(event) => updateTier(index, 'upto', event.target.value)}
                    />
                  </td>
                  <td>
                    <input
                      className="pb-input"
                      inputMode="decimal"
                      value={tier.input}
                      onChange={(event) => updateTier(index, 'input', event.target.value)}
                    />
                  </td>
                  <td>
                    <input
                      className="pb-input"
                      inputMode="decimal"
                      value={tier.output}
                      onChange={(event) => updateTier(index, 'output', event.target.value)}
                    />
                  </td>
                  <td>
                    <input
                      className="pb-input"
                      inputMode="decimal"
                      value={tier.cacheRead}
                      placeholder="—"
                      onChange={(event) => updateTier(index, 'cacheRead', event.target.value)}
                    />
                  </td>
                  <td>
                    <input
                      className="pb-input"
                      inputMode="decimal"
                      value={tier.cacheWrite}
                      placeholder="—"
                      onChange={(event) => updateTier(index, 'cacheWrite', event.target.value)}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="pb-link is-danger"
                      disabled={editor.tiers.length <= 1}
                      onClick={() =>
                        setEditor({ ...editor, tiers: editor.tiers.filter((_, i) => i !== index) })
                      }
                    >
                      删除
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="pb-section-head">
            <div className="pb-section-title">时段倍率（可选；命中第一条匹配规则时叠加倍率）</div>
            <button
              type="button"
              className="pb-btn"
              onClick={() => setEditor({ ...editor, timeRules: [...editor.timeRules, emptyRule()] })}
            >
              + 添加时段规则
            </button>
          </div>
          {editor.timeRules.length === 0 ? (
            <div className="pb-empty">未配置时段倍率，全天按标准价格计费。</div>
          ) : (
            <div className="pb-rules-editor">
              {editor.timeRules.map((rule, index) => (
                <div className="pb-rule-row" key={index}>
                  <div className="pb-rule-days">
                    {ALL_DAYS.map((day) => (
                      <label key={day.value} className="pb-check-label">
                        <input
                          type="checkbox"
                          checked={rule.days.includes(day.value)}
                          onChange={(event) =>
                            updateRule(index, {
                              days: event.target.checked
                                ? [...rule.days, day.value]
                                : rule.days.filter((value) => value !== day.value)
                            })
                          }
                        />
                        {day.label}
                      </label>
                    ))}
                  </div>
                  <div className="pb-rule-times">
                    <input
                      className="pb-input"
                      type="time"
                      value={rule.start}
                      onChange={(event) => updateRule(index, { start: event.target.value })}
                    />
                    <span>—</span>
                    <input
                      className="pb-input"
                      type="time"
                      value={rule.end}
                      onChange={(event) => updateRule(index, { end: event.target.value })}
                    />
                    <span>×</span>
                    <input
                      className="pb-input pb-input-rate"
                      inputMode="decimal"
                      value={rule.multiplier}
                      onChange={(event) => updateRule(index, { multiplier: event.target.value })}
                    />
                    <button
                      type="button"
                      className="pb-link is-danger"
                      onClick={() =>
                        setEditor({ ...editor, timeRules: editor.timeRules.filter((_, i) => i !== index) })
                      }
                    >
                      删除
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {editorError !== '' ? <div className="pb-state is-error">{editorError}</div> : null}
          <div className="pb-actions">
            <button type="button" className="pb-btn" onClick={() => setEditor(null)} disabled={busy !== ''}>
              取消
            </button>
            <button type="button" className="pb-btn is-primary" onClick={() => void submitEditor()} disabled={busy !== ''}>
              {busy === 'editor' ? '保存中…' : editor.mode === 'create' ? '创建方案' : '创建版本'}
            </button>
          </div>
        </div>
      ) : null}

      {loading ? (
        <div className="pb-state">加载价格方案…</div>
      ) : (
        <div className="pb-layout">
          <div className="pb-list">
            {books.length === 0 ? (
              <div className="pb-empty">暂无价格方案。点击「新建价格方案」创建 COST 或 SELL 方案。</div>
            ) : (
              books.map((book) => (
                <button
                  key={book.code}
                  type="button"
                  className={`pb-list-item ${book.code === selectedCode ? 'is-active' : ''}`}
                  onClick={() => setSelectedCode(book.code)}
                >
                  <div className="pb-list-item-head">
                    <span className="pb-list-item-code">{book.code}</span>
                    <span className={`pb-tag ${book.purpose === 'COST' ? 'is-cost' : 'is-sell'}`}>
                      {book.purpose}
                    </span>
                  </div>
                  <div className="pb-list-item-name">{book.name}</div>
                  <div className="pb-card-sub">
                    {book.pricingUnit === 'CREDIT' ? '积分计费' : book.currency} ·{' '}
                    {book.active ? `ACTIVE v${book.active.version}` : `最新 v${book.latest.version} ${book.latest.status}`} ·{' '}
                    {book.versions.length} 个版本
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="pb-detail">
            {detailLoading ? (
              <div className="pb-state">加载方案详情…</div>
            ) : detail === null ? (
              <div className="pb-empty">请选择一个价格方案查看详情与版本历史。</div>
            ) : (
              <>
                <div className="pb-head">
                  <div>
                    <div className="pb-title">
                      {detail.code}
                      <span className={`pb-tag ${detail.purpose === 'COST' ? 'is-cost' : 'is-sell'}`}>
                        {detail.purpose}
                      </span>
                      <span className={`pb-tag ${detail.versions[0]?.pricingUnit === 'CREDIT' ? 'is-draft' : 'is-off'}`}>
                        {detail.versions[0]?.pricingUnit === 'CREDIT' ? '积分模式' : '金额模式'}
                      </span>
                    </div>
                    <div className="pb-sub">
                      {detail.priceDomain} ·{' '}
                      {detail.active
                        ? `当前 ACTIVE v${detail.active.version} · ${detail.active.currency} · 生效 ${(detail.active.effectiveAt ?? detail.active.updatedAt).slice(0, 10)}`
                        : '暂无 ACTIVE 版本（价格尚未生效）'}
                    </div>
                  </div>
                  <div className="pb-actions">
                    <button type="button" className="pb-btn" onClick={openVersion}>
                      + 新建版本
                    </button>
                  </div>
                </div>

                <div className="pb-empty">
                  {detail.versions[0]?.pricingUnit === 'CREDIT'
                    ? '积分模式：档位值为每 1 积分可兑换的 Token 数。实际消耗积分 = 输入 Tokens ÷ 输入兑换比例 + 输出 Tokens ÷ 输出兑换比例（再乘时段倍率与网关计费倍率）。'
                    : '金额模式：档位值为每 1M Tokens 的价格；实际金额 = 按档位单价 × Tokens / 1M × 时段倍率 × 网关计费倍率。'}
                </div>
                <div className="pb-section-title">版本历史</div>
                <table className="pb-table">
                  <thead>
                    <tr>
                      <th>版本</th>
                      <th>状态</th>
                      <th>币种</th>
                      <th>生效日期</th>
                      <th>构成</th>
                      <th>备注</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.versions.map((version) => (
                      <tr key={version.version}>
                        <td>v{version.version}</td>
                        <td>
                          <span className={`pb-tag ${version.status === 'ACTIVE' ? 'is-on' : version.status === 'DRAFT' ? 'is-draft' : 'is-off'}`}>
                            {version.status}
                          </span>
                        </td>
                        <td>{version.currency}</td>
                        <td>{(version.effectiveAt ?? version.updatedAt).slice(0, 10)}</td>
                        <td>
                          {version.pricingUnit === 'CREDIT' ? '积分' : version.currency} · {version.tiers.length} 档 · {version.timeRules.length} 时段
                        </td>
                        <td>{version.note ?? '—'}</td>
                        <td>
                          <div className="pb-actions">
                            <button
                              type="button"
                              className="pb-link"
                              onClick={() =>
                                setSelectedVersion(selectedVersion === version.version ? null : version.version)
                              }
                            >
                              {selectedVersion === version.version ? '收起' : '查看'}
                            </button>
                            {version.status !== 'ACTIVE' && version.status !== 'ARCHIVED' ? (
                              <button
                                type="button"
                                className="pb-link"
                                disabled={busy !== ''}
                                onClick={() => void activate(detail.code, version.version)}
                              >
                                激活
                              </button>
                            ) : null}
                            {version.status !== 'ACTIVE' && version.status !== 'ARCHIVED' ? (
                              <button
                                type="button"
                                className="pb-link is-danger"
                                disabled={busy !== ''}
                                onClick={() => void archive(detail.code, version.version)}
                              >
                                归档
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {versionView ? (
                  <div className="pb-snapshot">
                    <div className="pb-section-title">
                      版本 v{versionView.version} · {versionView.status} · {versionView.currency}
                      {versionView.note ? ` · 备注：${versionView.note}` : ''}
                    </div>
                    <TiersTable tiers={versionView.tiers} currency={versionView.currency} pricingUnit={versionView.pricingUnit} />
                    <TimeRulesTable rules={versionView.timeRules} />
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
