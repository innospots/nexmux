import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useFormContext, useOptionalRenderer } from '@pactor-app/ui'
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

interface ModelPricingRecord {
  code: string
  name: string
  pricingSummary: string
  costPriceBookCode: string
  costRate: string
  tiers: Array<{ upto: number | null; input: number; output: number; cacheRead: number | null; cacheWrite: number | null }>
  timeMultipliers: Array<{ name: string; days: string; start: string; end: string; rate: number }>
  currency: string
  priceVersion: string
  priceEffective: string
  priceVersions: Array<{ version: string; effective: string; current: boolean; status: string; summary: string; note: string }>
}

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

const DAY_LABELS: Record<string, string> = {
  SUN: '周日',
  MON: '周一',
  TUE: '周二',
  WED: '周三',
  THU: '周四',
  FRI: '周五',
  SAT: '周六'
}

const DAY_ORDER = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']

function daysText(raw: unknown): string {
  if (!Array.isArray(raw)) return '每天'
  const days = raw.map((day) => String(day).toUpperCase())
  if (days.length === 0 || days.length === 7) return '每天'
  return DAY_ORDER.filter((day) => days.includes(day))
    .map((day) => DAY_LABELS[day] ?? day)
    .join('、')
}

function effectiveOf(version: PriceBookVersion): string {
  return (version.effectiveAt ?? version.updatedAt).slice(0, 10)
}

function normalizeVersions(versions: PriceBookVersion[]): PriceBookVersion[] {
  return [...versions].sort((left, right) => right.version - left.version)
}

function withModuleBase(href: string): string {
  if (!href.startsWith('/') || href.startsWith('//')) return href
  if (href === '/console' || href.startsWith('/console/')) return href
  const [path, query] = href.split('?')
  const target = `/console${path}`
  return query !== undefined ? `${target}?${query}` : target
}

function navigateTo(to: string): void {
  window.location.assign(withModuleBase(to))
}

function TiersTable({ tiers, currency }: { tiers: PriceTier[]; currency: string }) {
  if (tiers.length === 0) {
    return <div className="pb-empty">未配置价格档位。</div>
  }
  return (
    <table className="pb-table">
      <thead>
        <tr>
          <th>UPTO (tokens)</th>
          <th>INPUT ({currency}/1M)</th>
          <th>OUTPUT ({currency}/1M)</th>
          <th>CACHE READ</th>
          <th>CACHE WRITE</th>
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
  if (rules.length === 0) {
    return <div className="pb-empty">未配置时段倍率，全天按标准价格计费。</div>
  }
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

function describeDiff(base: PriceBookVersion, target: PriceBookVersion): string[] {
  const lines: string[] = []
  if (base.currency !== target.currency) lines.push(`币种：${base.currency} → ${target.currency}`)
  if (JSON.stringify(base.tiers) !== JSON.stringify(target.tiers)) {
    lines.push(`价格档位：${base.tiers.length} 档 → ${target.tiers.length} 档`)
    const max = Math.max(base.tiers.length, target.tiers.length)
    for (let index = 0; index < max; index += 1) {
      const left = base.tiers[index]
      const right = target.tiers[index]
      if (JSON.stringify(left) !== JSON.stringify(right)) {
        lines.push(
          `  档位 ${index + 1}: ${left ? `${left.input}/${left.output} (upto ${left.upto ?? '∞'})` : '无'} → ${right ? `${right.input}/${right.output} (upto ${right.upto ?? '∞'})` : '无'}`
        )
      }
    }
  }
  if (JSON.stringify(base.timeRules) !== JSON.stringify(target.timeRules)) {
    lines.push(`时段倍率：${base.timeRules.length} 条 → ${target.timeRules.length} 条`)
  }
  if (lines.length === 0) lines.push('该版本与当前生效版本的价格配置一致。')
  return lines
}

/** Read-only pricing tab for a model detail page (backed by the linked cost price book). */
export function ModelPricingPanel({ code }: { code?: string }) {
  const [model, setModel] = useState<ModelPricingRecord | null>(null)
  const [detail, setDetail] = useState<PriceBookDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null)
  const [diffBase, setDiffBase] = useState<number | null>(null)

  const load = useCallback(async (): Promise<void> => {
    if (!code) return
    setLoading(true)
    setError('')
    try {
      const record = await requestJson<ModelPricingRecord>(`/api/d/models/${encodeURIComponent(code)}`)
      setModel(record)
      if (record.costPriceBookCode !== '') {
        const book = await requestJson<PriceBookDetail>(
          `/api/d/price-books/${encodeURIComponent(record.costPriceBookCode)}`
        )
        setDetail({ ...book, versions: normalizeVersions(book.versions) })
      } else {
        setDetail(null)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [code])

  useEffect(() => {
    void load()
  }, [load])

  const versions = useMemo(() => (detail ? normalizeVersions(detail.versions) : []), [detail])
  const active = detail?.active ?? null
  const selected = selectedVersion === null ? null : versions.find((item) => item.version === selectedVersion) ?? null
  const diffTarget = diffBase === null ? null : versions.find((item) => item.version === diffBase) ?? null

  if (loading) return <div className="pb-state">加载定价信息…</div>
  if (error) return <div className="pb-state is-error">{error}</div>
  if (model === null) return <div className="pb-state">模型不存在。</div>

  const bookCode = model.costPriceBookCode
  return (
    <div className="pb-panel">
      <div className="pb-head">
        <div>
          <div className="pb-title">标准定价（成本价格方案）</div>
          <div className="pb-sub">
            {bookCode === ''
              ? '该模型尚未绑定成本价格方案，调用将标记为未定价。'
              : `方案 ${bookCode} · ${model.currency} · 当前版本 ${model.priceVersion === '' ? '—' : `v${model.priceVersion}`} · 生效 ${model.priceEffective}`}
          </div>
        </div>
        <div className="pb-actions">
          <button type="button" className="pb-btn" onClick={() => navigateTo('/price-books')}>
            管理价格方案
          </button>
          <button type="button" className="pb-btn is-primary" onClick={() => navigateTo(`/models/${encodeURIComponent(model.code)}/edit`)}>
            编辑定价
          </button>
        </div>
      </div>

      {bookCode === '' ? (
        <div className="pb-empty">
          未绑定成本价格方案。请在「编辑定价」中选择一个 COST 方案并设置成本倍率，或在价格方案页新建方案。
        </div>
      ) : detail === null ? (
        <div className="pb-empty">未找到价格方案 {bookCode} 的数据。</div>
      ) : (
        <>
          <div className="pb-grid">
            <div className="pb-card">
              <div className="pb-card-label">当前生效</div>
              <div className="pb-card-value">
                {active ? `v${active.version} · ${active.status}` : '暂无 ACTIVE 版本'}
              </div>
              <div className="pb-card-sub">
                {active ? `生效 ${effectiveOf(active)} · ${active.currency}` : '请在价格方案中激活一个版本'}
              </div>
            </div>
            <div className="pb-card">
              <div className="pb-card-label">价格档位</div>
              <div className="pb-card-value">{active?.tiers.length ?? 0}</div>
              <div className="pb-card-sub">按 input tokens 分档</div>
            </div>
            <div className="pb-card">
              <div className="pb-card-label">时段倍率</div>
              <div className="pb-card-value">{active?.timeRules.length ?? 0}</div>
              <div className="pb-card-sub">命中时段规则时叠加计算</div>
            </div>
            <div className="pb-card">
              <div className="pb-card-label">版本数量</div>
              <div className="pb-card-value">{versions.length}</div>
              <div className="pb-card-sub">含草稿 / 已归档版本</div>
            </div>
          </div>

          <div className="pb-section-title">当前生效档位</div>
          <TiersTable tiers={active?.tiers ?? []} currency={active?.currency ?? model.currency} />
          <div className="pb-section-title">当前时段倍率</div>
          <TimeRulesTable rules={active?.timeRules ?? []} />

          <div className="pb-section-title">版本历史</div>
          {versions.length === 0 ? (
            <div className="pb-empty">暂无版本记录。</div>
          ) : (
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
                {versions.map((version) => (
                  <tr key={version.version}>
                    <td>
                      v{version.version}
                      {version.status === 'ACTIVE' ? '（当前）' : ''}
                    </td>
                    <td>{version.status}</td>
                    <td>{version.currency}</td>
                    <td>{effectiveOf(version)}</td>
                    <td>
                      {version.tiers.length} 档 · {version.timeRules.length} 时段
                    </td>
                    <td>{version.note ?? '—'}</td>
                    <td>
                      <div className="pb-actions">
                        <button
                          type="button"
                          className="pb-link"
                          onClick={() => setSelectedVersion(selectedVersion === version.version ? null : version.version)}
                        >
                          {selectedVersion === version.version ? '收起快照' : '查看快照'}
                        </button>
                        {active !== null && version.version !== active.version ? (
                          <button
                            type="button"
                            className="pb-link"
                            onClick={() => setDiffBase(diffBase === version.version ? null : version.version)}
                          >
                            {diffBase === version.version ? '收起对比' : '对比当前'}
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {selected !== null ? (
            <div className="pb-snapshot">
              <div className="pb-section-title">
                版本 v{selected.version} 快照 · {selected.status} · {selected.currency} · 生效 {effectiveOf(selected)}
              </div>
              {selected.note ? <div className="pb-sub">备注：{selected.note}</div> : null}
              <TiersTable tiers={selected.tiers} currency={selected.currency} />
              <TimeRulesTable rules={selected.timeRules} />
            </div>
          ) : null}

          {diffTarget !== null && active !== null && diffTarget.version !== active.version ? (
            <div className="pb-snapshot">
              <div className="pb-section-title">
                版本 v{diffTarget.version} 与当前 v{active.version} 的差异
              </div>
              <pre className="pb-diff">{describeDiff(active, diffTarget).join('\n')}</pre>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}

/** Form-bound cost price book selector and preview for model create/edit pages. */
export function ModelPricingEditor() {
  const form = useFormContext()
  const [books, setBooks] = useState<Array<{ code: string; name: string; currency: string; status: string; version: number }>>([])
  const [bookCode, setBookCode] = useState<string>(() => {
    const value = form?.values?.costPriceBookCode
    return value === undefined || value === null ? '' : String(value)
  })
  const [costRate, setCostRate] = useState<string>(() => {
    const value = form?.values?.costRate
    return value === undefined || value === null ? '' : String(value)
  })
  const [detail, setDetail] = useState<PriceBookDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!form) return
    form.registerField('costPriceBookCode')
    form.registerField('costRate')
    if (form.values.costPriceBookCode === undefined) form.setValue('costPriceBookCode', bookCode)
    if (form.values.costRate === undefined || form.values.costRate === null) form.setValue('costRate', costRate)
    return () => {
      form.unregisterField('costPriceBookCode')
      form.unregisterField('costRate')
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const payload = await requestJson<{ items: PriceBookVersion[] }>('/api/d/price-books?purpose=COST')
        if (cancelled) return
        const byCode = new Map<string, PriceBookVersion[]>()
        for (const item of payload.items ?? []) {
          const list = byCode.get(item.code) ?? []
          list.push(item)
          byCode.set(item.code, list)
        }
        const summary = [...byCode.entries()]
          .map(([code, versions]) => {
            const active = versions.find((item) => item.status === 'ACTIVE')
            const latest = [...versions].sort((left, right) => right.version - left.version)[0]
            const chosen = active ?? latest!
            return {
              code,
              name: chosen.name ?? code,
              currency: chosen.currency,
              status: chosen.status,
              version: chosen.version
            }
          })
          .sort((left, right) => left.code.localeCompare(right.code))
        setBooks(summary)
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    if (bookCode === '') {
      setDetail(null)
      return
    }
    void requestJson<PriceBookDetail>(`/api/d/price-books/${encodeURIComponent(bookCode)}`)
      .then((book) => {
        if (!cancelled) setDetail({ ...book, versions: normalizeVersions(book.versions) })
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setDetail(null)
          setError(cause instanceof Error ? cause.message : '加载价格方案失败')
        }
      })
    return () => {
      cancelled = true
    }
  }, [bookCode])

  const updateBook = (value: string): void => {
    setBookCode(value)
    setError('')
    form?.setValue('costPriceBookCode', value)
  }

  const updateRate = (value: string): void => {
    setCostRate(value)
    form?.setValue('costRate', value)
  }

  const active = detail?.active ?? null

  return (
    <div className="pb-panel">
      <div className="pb-head">
        <div>
          <div className="pb-title">成本价格方案</div>
          <div className="pb-sub">
            模型通过绑定的 COST 价格方案计算供应商成本，可叠加成本倍率；价格档位与时段倍率请在「价格方案」页维护。
          </div>
        </div>
        <a className="pb-btn" href="/console/price-books" target="_blank" rel="noreferrer">
          管理价格方案
        </a>
      </div>

      {error !== '' ? <div className="pb-state is-error">{error}</div> : null}

      <div className="pb-form-row">
        <label className="pb-field">
          <span>成本价格方案</span>
          <select
            className="pb-input"
            value={bookCode}
            disabled={loading}
            onChange={(event) => updateBook(event.target.value)}
          >
            <option value="">未绑定（不计价）</option>
            {books.map((book) => (
              <option key={book.code} value={book.code}>
                {book.code} · {book.name}（v{book.version} {book.status} · {book.currency}）
              </option>
            ))}
          </select>
        </label>
        <label className="pb-field pb-field-rate">
          <span>成本倍率 C</span>
          <input
            className="pb-input"
            value={costRate}
            inputMode="decimal"
            placeholder="1"
            onChange={(event) => updateRate(event.target.value)}
          />
        </label>
      </div>

      {bookCode === '' ? (
        <div className="pb-empty">未绑定成本价格方案：保存后该模型调用将标记为 unpriced。</div>
      ) : active === null ? (
        <div className="pb-empty">该方案尚无 ACTIVE 版本，请先在价格方案页激活版本后再保存。</div>
      ) : (
        <>
          <div className="pb-card pb-card-wide">
            <div className="pb-card-label">当前生效版本</div>
            <div className="pb-card-value">
              v{active.version} · {active.currency} · 生效 {effectiveOf(active)}
            </div>
            <div className="pb-card-sub">
              {active.tiers.length} 个价格档位 · {active.timeRules.length} 条时段规则
            </div>
          </div>
          <div className="pb-section-title">价格档位</div>
          <TiersTable tiers={active.tiers} currency={active.currency} />
          <div className="pb-section-title">时段倍率</div>
          <TimeRulesTable rules={active.timeRules} />
        </>
      )}
    </div>
  )
}
