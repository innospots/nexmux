import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { csrfFetch } from '../http.js'

interface Supplier {
  providerCode: string
  providerName: string
  providerIcon: string
  providerModelId: string
  upstreamModelId: string
  displayName: string
  contextWindow: number | null
  maxOutput: number | null
  costPriceBookCode: string | null
  costRateValue: number
  routeCount: number
  status: 'enabled' | 'disabled'
  keyConfigured: boolean
  lastProbe: { ok: boolean; time: string; detail?: string } | null
}

interface ModelDetail {
  code: string
  name: string
  suppliers: Supplier[]
}

interface SupplierForm {
  providerCode: string
  upstreamModelId: string
  displayName: string
  contextWindow: string
  maxOutput: string
  enabled: boolean
  costPriceBookCode: string
  costRate: string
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

const EMPTY_FORM: SupplierForm = {
  providerCode: '',
  upstreamModelId: '',
  displayName: '',
  contextWindow: '',
  maxOutput: '',
  enabled: true,
  costPriceBookCode: '',
  costRate: ''
}

function formOfSupplier(supplier: Supplier): SupplierForm {
  return {
    providerCode: supplier.providerCode,
    upstreamModelId: supplier.upstreamModelId,
    displayName: supplier.displayName,
    contextWindow: supplier.contextWindow === null ? '' : String(supplier.contextWindow),
    maxOutput: supplier.maxOutput === null ? '' : String(supplier.maxOutput),
    enabled: supplier.status === 'enabled',
    costPriceBookCode: supplier.costPriceBookCode ?? '',
    costRate: String(supplier.costRateValue ?? 1)
  }
}

/** Provider-model bindings tab for a logical model family (real provider model catalog). */
export function ModelSuppliersPanel({ code }: { code?: string }) {
  const [model, setModel] = useState<ModelDetail | null>(null)
  const [providers, setProviders] = useState<Array<{ value: string; label: string }>>([])
  const [bookCodes, setBookCodes] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')

  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<SupplierForm>(EMPTY_FORM)
  const [formError, setFormError] = useState('')

  const load = useCallback(async (): Promise<void> => {
    if (!code) return
    try {
      const record = await requestJson<ModelDetail>(`/api/d/models/${encodeURIComponent(code)}`)
      setModel(record)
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

  useEffect(() => {
    void Promise.all([
      requestJson<{ items: Array<{ value: string; label: string }> }>('/api/d/provider-options').catch(() => ({ items: [] })),
      requestJson<{ items: Array<{ code: string }> }>('/api/d/price-books?purpose=COST').catch(() => ({ items: [] }))
    ]).then(([providerPayload, bookPayload]) => {
      setProviders(providerPayload.items ?? [])
      setBookCodes([...new Set((bookPayload.items ?? []).map((item) => item.code))].sort())
    })
  }, [])

  const suppliers = useMemo(() => model?.suppliers ?? [], [model])

  const openAdd = (): void => {
    setEditingId(null)
    setForm({ ...EMPTY_FORM, providerCode: providers[0]?.value ?? '' })
    setFormError('')
    setNotice('')
    setFormOpen(true)
  }

  const openEdit = (supplier: Supplier): void => {
    setEditingId(supplier.providerModelId)
    setForm(formOfSupplier(supplier))
    setFormError('')
    setNotice('')
    setFormOpen(true)
  }

  const closeForm = (): void => {
    setFormOpen(false)
    setEditingId(null)
    setFormError('')
  }

  const update = <K extends keyof SupplierForm>(key: K, value: SupplierForm[K]): void => {
    setForm((current) => ({ ...current, [key]: value }))
  }

  const save = async (): Promise<void> => {
    if (!code) return
    if (editingId === null && form.providerCode.trim() === '') {
      setFormError('请选择 Provider')
      return
    }
    if (form.upstreamModelId.trim() === '') {
      setFormError('请输入 Provider Model ID')
      return
    }
    const isEdit = editingId !== null
    setBusy('save')
    setFormError('')
    setNotice('')
    try {
      const payload = {
        ...(editingId === null ? { providerCode: form.providerCode } : {}),
        upstreamModelId: form.upstreamModelId.trim(),
        displayName: form.displayName.trim(),
        contextWindow: form.contextWindow.trim() === '' ? null : Number(form.contextWindow),
        maxOutput: form.maxOutput.trim() === '' ? null : Number(form.maxOutput),
        enabled: form.enabled,
        costPriceBookCode: form.costPriceBookCode,
        costRate: form.costRate.trim()
      }
      const updated = editingId === null
        ? await requestJson<ModelDetail>(`/api/d/models/${encodeURIComponent(code)}/suppliers`, {
            method: 'POST',
            body: JSON.stringify(payload)
          })
        : await requestJson<ModelDetail>(
            `/api/d/models/${encodeURIComponent(code)}/suppliers/${encodeURIComponent(editingId)}`,
            {
              method: 'PUT',
              body: JSON.stringify(payload)
            }
          )
      setModel(updated)
      setFormOpen(false)
      setEditingId(null)
      setNotice(isEdit ? '已保存供应商模型' : '已添加供应商模型')
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const remove = async (supplier: Supplier): Promise<void> => {
    if (!code) return
    if (!window.confirm(`确认移除供应商模型 ${supplier.providerName} · ${supplier.upstreamModelId}？若被路由引用将无法删除。`)) return
    setBusy(`delete:${supplier.providerModelId}`)
    setError('')
    setNotice('')
    try {
      await requestJson<{ ok: true }>(
        `/api/d/models/${encodeURIComponent(code)}/suppliers/${encodeURIComponent(supplier.providerModelId)}`,
        { method: 'DELETE' }
      )
      const nextSuppliers = suppliers.filter((item) => item.providerModelId !== supplier.providerModelId)
      setModel((current) => (current === null ? current : { ...current, suppliers: nextSuppliers }))
      setNotice('已移除供应商模型')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  if (loading) return <div className="pb-state">加载供应商模型绑定…</div>

  return (
    <div className="pb-panel">
      <div className="pb-head">
        <div>
          <div className="pb-title">供应商模型绑定</div>
          <div className="pb-sub">
            逻辑模型 {model?.code ?? code} 可映射到多个上游供应商模型；此处修改的启用状态、成本倍率与成本方案会写入真实的 nm_provider_model 记录并影响计费与配置快照。
          </div>
        </div>
        <button type="button" className="pb-btn is-primary" onClick={openAdd} disabled={busy !== ''}>
          + 添加供应商模型
        </button>
      </div>

      {error !== '' ? <div className="pb-state is-error">{error}</div> : null}
      {notice !== '' ? <div className="pb-state is-ok">{notice}</div> : null}

      {formOpen ? (
        <div className="sg-form">
          <div className="pb-title">{editingId === null ? '添加供应商模型' : '编辑供应商模型'}</div>
          <div className="pb-form-grid">
            <label className="pb-field">
              <span>Provider</span>
              <select
                className="pb-input"
                value={form.providerCode}
                disabled={editingId !== null}
                onChange={(event) => update('providerCode', event.target.value)}
              >
                <option value="">请选择供应商</option>
                {providers.map((provider) => (
                  <option key={provider.value} value={provider.value}>
                    {provider.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="pb-field">
              <span>Provider Model ID（上游真实模型 ID）</span>
              <input
                className="pb-input"
                value={form.upstreamModelId}
                disabled={editingId !== null}
                placeholder="例如 gpt-4o-mini"
                onChange={(event) => update('upstreamModelId', event.target.value)}
              />
            </label>
            <label className="pb-field">
              <span>展示名称</span>
              <input
                className="pb-input"
                value={form.displayName}
                placeholder="留空使用上游模型 ID"
                onChange={(event) => update('displayName', event.target.value)}
              />
            </label>
            <label className="pb-field">
              <span>上下文窗口（tokens）</span>
              <input
                className="pb-input"
                inputMode="numeric"
                value={form.contextWindow}
                placeholder="例如 128000"
                onChange={(event) => update('contextWindow', event.target.value)}
              />
            </label>
            <label className="pb-field">
              <span>最大输出（tokens）</span>
              <input
                className="pb-input"
                inputMode="numeric"
                value={form.maxOutput}
                placeholder="例如 8192"
                onChange={(event) => update('maxOutput', event.target.value)}
              />
            </label>
            <label className="pb-field">
              <span>成本价格方案（COST）</span>
              <select
                className="pb-input"
                value={form.costPriceBookCode}
                onChange={(event) => update('costPriceBookCode', event.target.value)}
              >
                <option value="">未绑定（未定价）</option>
                {bookCodes.map((bookCode) => (
                  <option key={bookCode} value={bookCode}>
                    {bookCode}
                  </option>
                ))}
              </select>
            </label>
            <label className="pb-field">
              <span>成本倍率 C（默认 1）</span>
              <input
                className="pb-input"
                inputMode="decimal"
                value={form.costRate}
                placeholder="1"
                onChange={(event) => update('costRate', event.target.value)}
              />
            </label>
            <label className="pb-field pb-field-check">
              <span>状态</span>
              <span className="sg-check">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(event) => update('enabled', event.target.checked)}
                />
                启用（参与路由选路与调用）
              </span>
            </label>
          </div>
          {formError !== '' ? <div className="pb-state is-error">{formError}</div> : null}
          <div className="pb-actions">
            <button type="button" className="pb-btn" onClick={closeForm} disabled={busy !== ''}>
              取消
            </button>
            <button type="button" className="pb-btn is-primary" onClick={() => void save()} disabled={busy !== ''}>
              {busy === 'save' ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
      ) : null}

      {suppliers.length === 0 ? (
        <div className="pb-empty">尚未绑定供应商模型；请先添加至少一个供应商模型后才能被路由引用。</div>
      ) : (
        <div className="sg-list">
          {suppliers.map((supplier) => (
            <div className="sg-card" key={supplier.providerModelId}>
              <div className="sg-card-head">
                <div>
                  <div className="sg-card-title">
                    {supplier.providerName}
                    <span className={`pb-tag ${supplier.status === 'enabled' ? 'is-on' : 'is-off'}`}>
                      {supplier.status === 'enabled' ? '启用' : '停用'}
                    </span>
                    {!supplier.keyConfigured ? <span className="pb-tag is-warn">未配置密钥</span> : null}
                  </div>
                  <div className="pb-sub">
                    Provider Model ID：{supplier.providerModelId} · 上游 ID：{supplier.upstreamModelId} · Provider：{supplier.providerCode}
                  </div>
                </div>
                <div className="pb-actions">
                  <button type="button" className="pb-link" onClick={() => openEdit(supplier)}>
                    编辑
                  </button>
                  <button
                    type="button"
                    className="pb-link is-danger"
                    disabled={busy === `delete:${supplier.providerModelId}`}
                    onClick={() => void remove(supplier)}
                  >
                    移除
                  </button>
                </div>
              </div>
              <div className="sg-meta-grid">
                <div>
                  <span className="pb-card-label">展示名称</span>
                  <div>{supplier.displayName}</div>
                </div>
                <div>
                  <span className="pb-card-label">上下文 / 最大输出</span>
                  <div>
                    {supplier.contextWindow === null ? '—' : supplier.contextWindow.toLocaleString('en-US')} /{' '}
                    {supplier.maxOutput === null ? '—' : supplier.maxOutput.toLocaleString('en-US')}
                  </div>
                </div>
                <div>
                  <span className="pb-card-label">成本方案</span>
                  <div>{supplier.costPriceBookCode ?? '未定价'}</div>
                </div>
                <div>
                  <span className="pb-card-label">成本倍率 C</span>
                  <div>×{supplier.costRateValue}</div>
                </div>
                <div>
                  <span className="pb-card-label">路由引用</span>
                  <div>{supplier.routeCount} 条</div>
                </div>
                <div>
                  <span className="pb-card-label">最近探测</span>
                  <div>
                    {supplier.lastProbe === null
                      ? '—'
                      : `${supplier.lastProbe.ok ? '成功' : '失败'} · ${supplier.lastProbe.time}${supplier.lastProbe.detail ? ` · ${supplier.lastProbe.detail}` : ''}`}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
