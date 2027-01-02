import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { csrfFetch } from '../http.js'

interface PriceBookVersion {
  code: string
  name: string | null
  purpose: string
  pricingUnit: 'CURRENCY' | 'CREDIT'
  version: number
  status: string
  currency: string
  tiers: Array<{ upto: number | null; input: string; output: string; cacheRead: string | null; cacheWrite: string | null }>
}

interface ClientDetail {
  code: string
  name: string
  billingPolicy?: { sellPriceBookCode?: string; billingMultiplier?: string }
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

interface SellBookSummary {
  code: string
  name: string
  pricingUnit: 'CURRENCY' | 'CREDIT'
  currency: string
  version: number
  status: string
  tiers: PriceBookVersion['tiers']
}

/** Gateway-level pricing/billing policy panel (overrides route/member SELL book + multiplier). */
export function GatewayBillingPolicy({ code }: { code?: string }) {
  const [detail, setDetail] = useState<ClientDetail | null>(null)
  const [books, setBooks] = useState<SellBookSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [sellPriceBookCode, setSellPriceBookCode] = useState('')
  const [billingMultiplier, setBillingMultiplier] = useState('1')

  const load = useCallback(async (): Promise<void> => {
    if (!code) return
    try {
      const [client, payload] = await Promise.all([
        requestJson<ClientDetail>(`/api/d/clients/${encodeURIComponent(code)}`),
        requestJson<{ items: PriceBookVersion[] }>('/api/d/price-books?purpose=SELL')
      ])
      setDetail(client)
      setSellPriceBookCode(client.billingPolicy?.sellPriceBookCode ?? '')
      setBillingMultiplier(client.billingPolicy?.billingMultiplier ?? '1')
      const grouped = new Map<string, PriceBookVersion[]>()
      for (const item of payload.items ?? []) {
        const list = grouped.get(item.code) ?? []
        list.push(item)
        grouped.set(item.code, list)
      }
      const summaries = [...grouped.entries()]
        .map(([bookCode, versions]) => {
          const sorted = [...versions].sort((a, b) => b.version - a.version)
          const active = sorted.find((v) => v.status === 'ACTIVE') ?? sorted[0]!
          return {
            code: bookCode,
            name: active.name ?? bookCode,
            pricingUnit: active.pricingUnit,
            currency: active.currency,
            version: active.version,
            status: active.status,
            tiers: active.tiers
          } satisfies SellBookSummary
        })
        .sort((a, b) => a.code.localeCompare(b.code))
      setBooks(summaries)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [code])

  useEffect(() => {
    void load()
  }, [load])

  const selectedBook = useMemo(() => books.find((book) => book.code === sellPriceBookCode) ?? null, [books, sellPriceBookCode])

  const save = async (): Promise<void> => {
    if (!code) return
    const multiplier = Number(billingMultiplier)
    if (!Number.isFinite(multiplier) || multiplier <= 0) {
      setError('计费倍率必须是大于 0 的数字')
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await requestJson<ClientDetail>(`/api/d/clients/${encodeURIComponent(code)}`, {
        method: 'PUT',
        body: JSON.stringify({
          billingPolicy: {
            sellPriceBookCode,
            billingMultiplier: billingMultiplier.trim() || '1'
          }
        })
      })
      setNotice('网关定价与计费策略已保存')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const reset = async (): Promise<void> => {
    setSellPriceBookCode('')
    setBillingMultiplier('1')
    setNotice('')
    setError('')
    if (!code) return
    setBusy(true)
    try {
      await requestJson<ClientDetail>(`/api/d/clients/${encodeURIComponent(code)}`, {
        method: 'PUT',
        body: JSON.stringify({ billingPolicy: { sellPriceBookCode: '', billingMultiplier: '1' } })
      })
      setNotice('已恢复为继承路由/成员售价方案')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <div className="pb-state">加载网关定价策略…</div>

  const unit = selectedBook?.pricingUnit ?? 'CURRENCY'
  return (
    <div className="pb-panel" aria-label="网关定价与计费策略">
      <div className="pb-head">
        <div>
          <div className="pb-title">定价与计费策略</div>
          <div className="pb-sub">
            本网关可挂载独立的售价方案与计费倍率：网关策略优先于路由/成员价格；未配置时继承路由成员的 SELL 售价方案。
          </div>
        </div>
        <div className="pb-actions">
          {detail?.billingPolicy?.sellPriceBookCode ? (
            <button type="button" className="pb-btn" onClick={() => void reset()} disabled={busy}>
              恢复继承路由
            </button>
          ) : null}
          <button type="button" className="pb-btn is-primary" onClick={() => void save()} disabled={busy}>
            {busy ? '保存中…' : '保存策略'}
          </button>
        </div>
      </div>

      {error !== '' ? <div className="pb-state is-error">{error}</div> : null}
      {notice !== '' ? <div className="pb-state is-ok">{notice}</div> : null}

      <div className="pb-form-grid">
        <label className="pb-field">
          <span>网关售价方案（SELL，可选覆盖）</span>
          <select
            className="pb-input"
            value={sellPriceBookCode}
            onChange={(event) => setSellPriceBookCode(event.target.value)}
          >
            <option value="">继承路由/成员售价方案</option>
            {books.map((book) => (
              <option key={book.code} value={book.code}>
                {book.code} · {book.name}（{book.pricingUnit === 'CREDIT' ? '积分模式' : book.currency} · v{book.version} {book.status}）
              </option>
            ))}
          </select>
        </label>
        <label className="pb-field">
          <span>网关计费倍率（默认 1；0.8 表示八折，1.2 表示加价 20%）</span>
          <input
            className="pb-input"
            inputMode="decimal"
            value={billingMultiplier}
            placeholder="1"
            onChange={(event) => setBillingMultiplier(event.target.value)}
          />
        </label>
      </div>

      <div className="pb-card pb-card-wide">
        <div className="pb-card-label">当前网关生效策略</div>
        <div className="pb-card-value">
          {sellPriceBookCode === '' ? '继承路由 / 成员 SELL 方案' : `${sellPriceBookCode} · ${unit === 'CREDIT' ? '积分计费' : selectedBook?.currency ?? '金额'}`}
        </div>
        <div className="pb-card-sub">
          计费倍率 ×{billingMultiplier || '1'}
          {selectedBook
            ? ` · 版本 v${selectedBook.version} ${selectedBook.status} · ${selectedBook.tiers.length} 档`
            : sellPriceBookCode === ''
              ? ' · 使用路由或成员上配置的 sellPriceBookCode'
              : ''}
        </div>
      </div>

      <div className="pb-sub">
        {sellPriceBookCode === ''
          ? '继承模式下：路由成员配置了 sellPriceBookCode 时优先用成员价格，否则用路由 pricing.sellPriceBookCode。'
          : unit === 'CREDIT'
            ? '积分模式：billed（积分）=（输入 Tokens ÷ 输入每积分 Token 数 + 输出 Tokens ÷ 输出每积分 Token 数 + 缓存 ÷ 对应每积分 Token 数）× 时段倍率 × 网关计费倍率；成本仍按供应商模型 COST 方案单独计算。'
            : '金额模式：billed（金额）= 命中档位单价 × Tokens / 1M × 时段倍率 × 网关计费倍率；成本按供应商模型 COST 方案 × costRate 计算，毛利 = billed - cost。'}
      </div>
      <div className="pb-sub">
        计价归属：成本价挂在供应商模型（COST）；列表售价挂在路由/路由成员（SELL）；网关本面板为网关级覆盖策略；请求日志会固化命中的方案、版本、倍率与换算快照。
      </div>
    </div>
  )
}
