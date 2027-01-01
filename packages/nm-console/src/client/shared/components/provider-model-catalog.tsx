import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useOptionalRenderer } from '@pactor-app/ui'
import { csrfFetch } from '../http.js'

interface ModelSettings {
  displayName: string
  aliasOf: string
  contextWindow: string
  maxOutput: string
  reasoningEffort: string
  priceInput: string
  priceOutput: string
  priceCacheRead: string
  priceCacheWrite: string
  priceLongContext: string
  supportsImage: boolean
  protocol: string
  thinkingLevels: string[]
  headers: Array<{ key: string; value: string }>
  systemPrompt: string
}

interface ModelChip {
  id: string
  code: string
  name: string
  series: string
  contextLabel: string
  status: 'enabled' | 'disabled'
  selected: boolean
  enabled: boolean
  latest: boolean
  isFree: boolean
  isNew: boolean
  isLimited: boolean
  pricing: string
  configured: boolean
  settings?: Partial<ModelSettings>
}

interface ModelGroup {
  key: string
  label: string
  models: ModelChip[]
}

interface FilterItem {
  value: string
  text: string
}

interface ModelsView {
  providerCode: string
  filters: FilterItem[]
  groups: ModelGroup[]
  total: number
  filteredTotal: number
  selectedCount: number
  availableCount: number
  activeFilter: string
  keyword: string
  lastPulledAt: string
  cached: boolean
  cacheFetchedAt: string
  cacheTtlSeconds: number
}

interface PullResult {
  selectedModelIds: string[]
}

interface TestResult {
  tested: number
  passed: number
  failed: number
  results: Array<{ id: string; ok: boolean; latencyMs: number; detail: string }>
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
    ...init,
  })
  const payload = (await response.json().catch(() => ({}))) as Envelope<T>
  if (!response.ok || payload.success === false) {
    throw new Error(payload.message ?? `请求失败（HTTP ${response.status}）`)
  }
  return payload.data as T
}

const MODULE_BASE = '/console'

function withModuleBase(href: string): string {
  if (!href.startsWith('/') || href.startsWith('//')) return href
  if (href === MODULE_BASE || href.startsWith(`${MODULE_BASE}/`)) return href
  return `${MODULE_BASE}${href}`
}

const PROTOCOL_OPTIONS = [
  { value: 'auto', label: '自动' },
  { value: 'openai-completions', label: 'OpenAI' },
  { value: 'openai-responses', label: 'Responses' },
  { value: 'anthropic-messages', label: 'Anthropic' },
  { value: 'google-generative-ai', label: 'Gemini' },
  { value: 'typesafe-system-one', label: 'System One' },
]

const THINKING_LEVELS = [
  { value: 'none', label: '不考虑' },
  { value: 'minimal', label: '最低' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
  { value: 'xhigh', label: '很高' },
  { value: 'max', label: '最高' },
  { value: 'sustained', label: '持续' },
]

function defaultDraft(model?: ModelChip): ModelSettings {
  const s = model?.settings ?? {}
  return {
    displayName: s.displayName ?? '',
    aliasOf: s.aliasOf ?? model?.id ?? '',
    contextWindow: s.contextWindow ?? '',
    maxOutput: s.maxOutput ?? '',
    reasoningEffort: s.reasoningEffort ?? 'agent',
    priceInput: s.priceInput ?? '',
    priceOutput: s.priceOutput ?? '',
    priceCacheRead: s.priceCacheRead ?? '',
    priceCacheWrite: s.priceCacheWrite ?? '',
    priceLongContext: s.priceLongContext ?? '',
    supportsImage: s.supportsImage === true,
    protocol: s.protocol ?? 'auto',
    thinkingLevels: Array.isArray(s.thinkingLevels) ? s.thinkingLevels : [],
    headers: Array.isArray(s.headers) ? s.headers.map((h) => ({ key: h.key ?? '', value: h.value ?? '' })) : [],
    systemPrompt: s.systemPrompt ?? '',
  }
}

/**
 * Provider model catalog panel: all fetched models grouped by series, with
 * usage-selected state, filters, cache info, manual model operations and
 * per-model settings (alias, limits, pricing, protocol, thinking, prompt, headers).
 */
export function ProviderModelCatalog({ providerCode }: { providerCode?: string }) {
  const renderer = useOptionalRenderer()
  const code = providerCode ?? ''
  const [view, setView] = useState<ModelsView | null>(null)
  const [filter, setFilter] = useState('all')
  const [keyword, setKeyword] = useState('')
  const [modelId, setModelId] = useState('')
  const [addCheck, setAddCheck] = useState<{ id: string; ok: boolean; latencyMs: number; detail: string } | null>(null)
  const [addConfirm, setAddConfirm] = useState(false)
  const [modelChecks, setModelChecks] = useState<Record<string, { ok: boolean; detail: string; latencyMs: number }>>({})
  const [checkingModelId, setCheckingModelId] = useState<string | null>(null)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [testResult, setTestResult] = useState<TestResult | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [addModalOpen, setAddModalOpen] = useState(false)
  const [selectModalOpen, setSelectModalOpen] = useState(false)
  const [selectView, setSelectView] = useState<ModelsView | null>(null)
  const [selectLoading, setSelectLoading] = useState(false)
  const [selectDraft, setSelectDraft] = useState<string[]>([])
  const [draft, setDraft] = useState<ModelSettings>(() => defaultDraft())

  const load = useCallback(
    async (nextFilter = filter, nextKeyword = keyword): Promise<ModelsView | null> => {
      if (!code) return null
      try {
        const query = `filter=${encodeURIComponent(nextFilter)}&keyword=${encodeURIComponent(nextKeyword)}`
        const data = await requestJson<ModelsView>(
          `/api/d/providers/${encodeURIComponent(code)}/models-view?${query}`,
        )
        setView(data)
        setError('')
        return data
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        return null
      }
    },
    [code, filter, keyword],
  )

  useEffect(() => {
    void load(filter, keyword)
  }, [code, filter, keyword, load])

  const allChips = useMemo(
    () => (view?.groups ?? []).flatMap((group) => group.models),
    [view],
  )
  const activeModel = useMemo(
    () => allChips.find((model) => model.id === activeId) ?? null,
    [allChips, activeId],
  )

  const runAction = async (name: string, action: () => Promise<void>): Promise<void> => {
    setBusy(name)
    setMessage('')
    setError('')
    try {
      await action()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy('')
    }
  }

  const refreshCatalog = (): void => {
    void runAction('refresh', async () => {
      const pull = await requestJson<PullResult>(
        `/api/d/providers/${encodeURIComponent(code)}/pull-models?refresh=true`,
      )
      await requestJson(`/api/d/providers/${encodeURIComponent(code)}/pull-models/apply`, {
        method: 'POST',
        body: JSON.stringify({ selectedModelIds: pull.selectedModelIds ?? [] }),
      })
      setTestResult(null)
      await load(filter, keyword)
      setMessage('已重新获取当前模型列表，并同步最新抓取结果。')
    })
  }

  const clearCache = (): void => {
    void runAction('clear', async () => {
      await requestJson(`/api/d/providers/${encodeURIComponent(code)}/model-cache/clear`, {
        method: 'POST',
        body: '{}',
      })
      await load(filter, keyword)
      setMessage('已清除模型列表缓存。')
    })
  }

  const openAddModal = (): void => {
    setModelId('')
    setAddCheck(null)
    setAddConfirm(false)
    setError('')
    setMessage('')
    setAddModalOpen(true)
  }

  const testAddModel = (): void => {
    const id = modelId.trim()
    if (id === '') {
      setError('请输入要测试的模型 ID')
      return
    }
    void runAction('check-add', async () => {
      const result = await requestJson<{ id: string; ok: boolean; latencyMs: number; detail: string }>(
        `/api/d/providers/${encodeURIComponent(code)}/models-check`,
        { method: 'POST', body: JSON.stringify({ modelId: id }) },
      )
      setAddCheck(result)
      setAddConfirm(false)
    })
  }

  const testModelAvailability = (model: ModelChip): void => {
    setCheckingModelId(model.id)
    void (async () => {
      try {
        const result = await requestJson<{ id: string; ok: boolean; latencyMs: number; detail: string }>(
          `/api/d/providers/${encodeURIComponent(code)}/models-check`,
          { method: 'POST', body: JSON.stringify({ modelId: model.id }) },
        )
        setModelChecks((prev) => ({
          ...prev,
          [model.id]: { ok: result.ok, detail: result.detail, latencyMs: result.latencyMs },
        }))
      } catch (e) {
        setModelChecks((prev) => ({
          ...prev,
          [model.id]: { ok: false, detail: e instanceof Error ? e.message : String(e), latencyMs: 0 },
        }))
      } finally {
        setCheckingModelId(null)
      }
    })()
  }

  const submitAddModel = (): void => {
    const id = modelId.trim()
    if (id === '') {
      setError('请输入要添加的模型 ID')
      return
    }
    if (addCheck?.ok !== true || addCheck.id !== id) {
      setError('请先点击测试图标验证模型可用性')
      return
    }
    if (!addConfirm) {
      setError('请勾选确认添加该模型')
      return
    }
    void runAction('add', async () => {
      await requestJson(`/api/d/providers/${encodeURIComponent(code)}/models-add`, {
        method: 'POST',
        body: JSON.stringify({ modelId: id }),
      })
      setModelId('')
      setAddCheck(null)
      setAddConfirm(false)
      setAddModalOpen(false)
      await load(filter, keyword)
      setMessage(`已添加模型「${id}」。`)
    })
  }

  const testSelected = (): void => {
    void runAction('test', async () => {
      const result = await requestJson<TestResult>(
        `/api/d/providers/${encodeURIComponent(code)}/models-test`,
        { method: 'POST', body: '{}' },
      )
      setTestResult(result)
      setMessage(
        result.tested === 0
          ? '尚未选中可用于测试的模型，请先选用模型。'
          : `测试完成：共 ${result.tested} 个，通过 ${result.passed} 个，失败 ${result.failed} 个。`,
      )
    })
  }

  const openSettings = (): void => {
    const to = withModuleBase(`/providers/${code}/edit`)
    if (renderer === null) {
      window.location.assign(to)
      return
    }
    void renderer.engine.execute({ action: 'navigate', params: { to } })
  }

  const openSelectModal = (): void => {
    setError('')
    setMessage('')
    setSelectModalOpen(true)
    setSelectView(null)
    setSelectLoading(true)
    void (async () => {
      try {
        const full = await requestJson<ModelsView>(
          `/api/d/providers/${encodeURIComponent(code)}/models-view?filter=all&keyword=`,
        )
        const fullChips = full.groups.flatMap((group) => group.models)
        setSelectView(full)
        setSelectDraft(fullChips.filter((model) => model.selected).map((model) => model.id))
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setSelectLoading(false)
      }
    })()
  }

  const selectAllChips = (selectView?.groups ?? []).flatMap((group) => group.models)

  const toggleSelectDraft = (id: string): void => {
    setSelectDraft((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const applySelection = (): void => {
    void runAction('select', async () => {
      await requestJson(`/api/d/providers/${encodeURIComponent(code)}/pull-models/apply`, {
        method: 'POST',
        body: JSON.stringify({ selectedModelIds: selectDraft }),
      })
      setSelectModalOpen(false)
      await load(filter, keyword)
      setMessage(
        selectDraft.length > 0
          ? `已选择 ${selectDraft.length} 个模型可用，其余模型保留展示但不可使用。`
          : '未指定模型，已按规则恢复全部模型可用。',
      )
    })
  }

  const openModelSettings = (model: ModelChip): void => {
    if (!model.selected) {
      setError('该模型未选用，请先通过「重新获取模型列表」选择模型后再配置。')
      return
    }
    setError('')
    setMessage('')
    setActiveId(model.id)
    setDraft(defaultDraft(model))
  }

  const saveModelSettings = (): void => {
    if (activeId === null) return
    void runAction('save-settings', async () => {
      await requestJson(`/api/d/providers/${encodeURIComponent(code)}/models-settings`, {
        method: 'POST',
        body: JSON.stringify({ modelId: activeId, settings: draft }),
      })
      await load(filter, keyword)
      setActiveId(null)
      setMessage(`模型「${activeId}」设置已保存。`)
    })
  }

  const updateDraft = <K extends keyof ModelSettings>(key: K, value: ModelSettings[K]): void => {
    setDraft((prev) => ({ ...prev, [key]: value }))
  }

  const toggleThinking = (value: string): void => {
    setDraft((prev) => ({
      ...prev,
      thinkingLevels: prev.thinkingLevels.includes(value)
        ? prev.thinkingLevels.filter((item) => item !== value)
        : [...prev.thinkingLevels, value],
    }))
  }

  const addHeader = (): void => {
    setDraft((prev) => ({ ...prev, headers: [...prev.headers, { key: '', value: '' }] }))
  }

  const updateHeader = (index: number, field: 'key' | 'value', value: string): void => {
    setDraft((prev) => ({
      ...prev,
      headers: prev.headers.map((item, i) => (i === index ? { ...item, [field]: value } : item)),
    }))
  }

  const removeHeader = (index: number): void => {
    setDraft((prev) => ({ ...prev, headers: prev.headers.filter((_, i) => i !== index) }))
  }

  if (error !== '' && view === null) {
    return <div className="model-catalog-error">{error}</div>
  }

  return (
    <div className="model-catalog">
      <div className="model-catalog-toolbar">
        <div className="model-catalog-top-row">
          <div className="model-catalog-filters">
            {(view?.filters ?? []).map((item) => (
              <button
                key={item.value}
                type="button"
                className={`model-catalog-filter ${filter === item.value ? 'is-active' : ''}`}
                onClick={() => setFilter(item.value)}
              >
                {item.text}
              </button>
            ))}
          </div>
          <div className="model-catalog-summary">
            <span>共 {view?.total ?? 0} 个抓取模型</span>
            <span>已选用 {view?.selectedCount ?? 0} 个</span>
          </div>
          <div className="model-catalog-actions">
            <button type="button" className="model-catalog-btn is-primary" onClick={openAddModal}>
              + 添加模型
            </button>
            <button type="button" className="model-catalog-btn" onClick={openSelectModal}>
              设置选择
            </button>
            <button type="button" className="model-catalog-btn" disabled={busy !== ''} onClick={refreshCatalog}>
              {busy === 'refresh' ? '获取中…' : '重新获取模型列表'}
            </button>
          </div>
        </div>
      </div>

      {message !== '' ? <div className="model-catalog-message">{message}</div> : null}
      {error !== '' ? <div className="model-catalog-error">{error}</div> : null}

      {(view?.groups ?? []).length === 0 ? (
        <div className="model-catalog-empty">
          {view?.total === 0
            ? '暂无模型：可手动输入模型 ID 添加，或点击「重新获取模型列表」。'
            : '当前筛选条件下没有匹配的模型。'}
        </div>
      ) : (
        <div className="model-catalog-groups">
          {(view?.groups ?? []).map((group) => (
            <section key={group.key} className="model-catalog-group">
              <div className="model-catalog-group-title">{group.label}</div>
              <div className="model-catalog-chips">
                {group.models.map((model) => (
                  <span
                    key={model.code}
                    className={`model-catalog-chip ${model.selected ? 'is-selected' : 'is-unselected'} ${activeId === model.id ? 'is-active' : ''}`}
                    title={`${model.id} · ${model.pricing} · ${model.selected ? '已选用（可使用）' : '未选用（不可使用）'}`}
                  >
                    <span className="model-catalog-chip-main">
                      <span className="model-catalog-chip-name">{model.settings?.displayName || model.name}</span>
                      <span className="model-catalog-tag is-context">{model.contextLabel}</span>
                      {model.configured ? <span className="model-catalog-tag is-configured">已配置</span> : null}
                      {model.selected ? <span className="model-catalog-tag is-selected">已选用</span> : null}
                      {model.isNew ? <span className="model-catalog-tag is-new">新</span> : null}
                      {model.isFree ? <span className="model-catalog-tag is-free">免费</span> : null}
                      {model.isLimited ? <span className="model-catalog-tag is-limited">限时</span> : null}
                      {!model.selected ? <span className="model-catalog-tag is-off">未选用</span> : null}
                    </span>
                    {model.selected ? (
                      <button
                        type="button"
                        className={`model-catalog-chip-test ${modelChecks[model.id]?.ok === true ? 'is-ok' : modelChecks[model.id]?.ok === false ? 'is-fail' : ''}`}
                        aria-label={`测试模型 ${model.name}`}
                        title={modelChecks[model.id]?.detail ?? '测试模型是否可用'}
                        disabled={checkingModelId === model.id}
                        onClick={() => testModelAvailability(model)}
                      >
                        {checkingModelId === model.id
                          ? '…'
                          : modelChecks[model.id]?.ok === true
                            ? '✓'
                            : modelChecks[model.id]?.ok === false
                              ? '✕'
                              : (
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" />
                                </svg>
                              )}
                      </button>
                    ) : null}
                    {model.selected ? (
                      <button
                        type="button"
                        className="model-catalog-chip-edit"
                        aria-label={`设置模型 ${model.name}`}
                        title="模型设置"
                        onClick={() => openModelSettings(model)}
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      </button>
                    ) : null}
                  </span>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {activeModel !== null ? (
        <div
          className="model-modal-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setActiveId(null)
          }}
        >
        <div className="model-settings-panel model-modal" role="dialog" aria-modal="true" aria-label={`模型设置 ${activeModel.id}`}>
          <div className="model-settings-head">
            <div className="model-settings-title-row">
              <span className="model-settings-title">模型设置</span>
              <span className="model-settings-model">{activeModel.id}</span>
              <span className="model-catalog-tag is-selected">已选用</span>
            </div>
            <button type="button" className="model-settings-close" onClick={() => setActiveId(null)}>
              关闭
            </button>
          </div>

          <div className="model-settings-grid">
            <label className="model-settings-field">
              <span>列名</span>
              <input
                value={draft.displayName}
                placeholder={activeModel.name}
                onChange={(event) => updateDraft('displayName', event.target.value)}
              />
            </label>
            <label className="model-settings-field">
              <span>等同于</span>
              <input
                value={draft.aliasOf}
                placeholder="上游模型 ID"
                onChange={(event) => updateDraft('aliasOf', event.target.value)}
              />
            </label>
            <label className="model-settings-field">
              <span>上下文窗口</span>
              <input
                value={draft.contextWindow}
                placeholder="例如 200000"
                onChange={(event) => updateDraft('contextWindow', event.target.value)}
              />
            </label>
            <label className="model-settings-field">
              <span>最大输出</span>
              <input
                value={draft.maxOutput}
                placeholder="例如 32768"
                onChange={(event) => updateDraft('maxOutput', event.target.value)}
              />
            </label>
            <label className="model-settings-field">
              <span>推理强度</span>
              <select
                value={draft.reasoningEffort}
                onChange={(event) => updateDraft('reasoningEffort', event.target.value)}
              >
                <option value="agent">按 Agent 默认</option>
                <option value="none">不考虑</option>
                <option value="low">低</option>
                <option value="medium">中</option>
                <option value="high">高</option>
                <option value="xhigh">很高</option>
                <option value="max">最高</option>
              </select>
            </label>
          </div>

          <div className="model-settings-section">
            <div className="model-settings-label">价格（$ / 百万 tokens）</div>
            <div className="model-settings-price-grid">
              {(
                [
                  ['priceInput', '输入'],
                  ['priceOutput', '输出'],
                  ['priceCacheRead', '缓存读取'],
                  ['priceCacheWrite', '缓存写入'],
                  ['priceLongContext', '长上下文价格'],
                ] as Array<[keyof ModelSettings, string]>
              ).map(([key, label]) => (
                <label key={key} className="model-settings-price-field">
                  <span>{label}</span>
                  <input
                    value={String(draft[key] ?? '')}
                    placeholder="0"
                    onChange={(event) => updateDraft(key, event.target.value as never)}
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="model-settings-section">
            <div className="model-settings-inline">
              <label className="model-settings-check">
                <input
                  type="checkbox"
                  checked={draft.supportsImage}
                  onChange={(event) => updateDraft('supportsImage', event.target.checked)}
                />
                <span>支持图片输入</span>
              </label>
              <div className="model-settings-protocols">
                {PROTOCOL_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={`model-settings-protocol ${draft.protocol === option.value ? 'is-active' : ''}`}
                    onClick={() => updateDraft('protocol', option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="model-settings-section">
            <div className="model-settings-label">思考等级</div>
            <div className="model-settings-thinking">
              {THINKING_LEVELS.map((level) => (
                <label key={level.value} className="model-settings-check">
                  <input
                    type="checkbox"
                    checked={draft.thinkingLevels.includes(level.value)}
                    onChange={() => toggleThinking(level.value)}
                  />
                  <span>{level.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="model-settings-section">
            <div className="model-settings-label">请求头</div>
            <div className="model-settings-headers">
              {draft.headers.map((header, index) => (
                <div key={index} className="model-settings-header-row">
                  <input
                    value={header.key}
                    placeholder="请求头名称"
                    onChange={(event) => updateHeader(index, 'key', event.target.value)}
                  />
                  <input
                    value={header.value}
                    placeholder="值"
                    onChange={(event) => updateHeader(index, 'value', event.target.value)}
                  />
                  <button type="button" onClick={() => removeHeader(index)} aria-label="删除请求头">
                    删除
                  </button>
                </div>
              ))}
              <button type="button" className="model-settings-add-header" onClick={addHeader}>
                + 添加请求头
              </button>
            </div>
          </div>

          <label className="model-settings-section model-settings-field">
            <span>系统提示词</span>
            <textarea
              rows={3}
              value={draft.systemPrompt}
              placeholder="可选，覆盖该模型的默认系统提示词"
              onChange={(event) => updateDraft('systemPrompt', event.target.value)}
            />
          </label>

          <div className="model-settings-actions">
            <button
              type="button"
              className="model-catalog-btn"
              onClick={() => setDraft(defaultDraft(activeModel))}
            >
              恢复默认
            </button>
            <button type="button" className="model-catalog-btn" onClick={() => setActiveId(null)}>
              取消
            </button>
            <button
              type="button"
              className="model-catalog-btn is-primary"
              disabled={busy !== ''}
              onClick={saveModelSettings}
            >
              {busy === 'save-settings' ? '保存中…' : '保存模型设置'}
            </button>
          </div>
        </div>
        </div>
      ) : null}

      {addModalOpen ? (
        <div
          className="model-modal-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setAddModalOpen(false)
          }}
        >
          <div className="model-settings-panel model-modal model-modal-sm" role="dialog" aria-modal="true" aria-label="添加模型">
            <div className="model-settings-head">
              <div className="model-settings-title-row">
                <span className="model-settings-title">添加模型</span>
              </div>
              <button type="button" className="model-settings-close" onClick={() => setAddModalOpen(false)}>
                关闭
              </button>
            </div>
            <div className="model-check-row">
              <input
                value={modelId}
                placeholder="输入上游模型 ID，例如 gpt-5-preview"
                onChange={(event) => {
                  setModelId(event.target.value)
                  setAddCheck(null)
                  setAddConfirm(false)
                  if (error !== '') setError('')
                }}
              />
              <button
                type="button"
                className={`model-check-icon-btn ${addCheck?.ok === true && addCheck.id === modelId.trim() ? 'is-ok' : addCheck?.ok === false ? 'is-fail' : ''}`}
                aria-label="测试模型是否可用"
                title="测试模型是否可用"
                disabled={busy !== ''}
                onClick={testAddModel}
              >
                {busy === 'check-add'
                  ? '…'
                  : addCheck?.ok === true && addCheck.id === modelId.trim()
                    ? '✓'
                    : addCheck?.ok === false
                      ? '✕'
                      : (
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" />
                        </svg>
                      )}
              </button>
            </div>
            {addCheck !== null && addCheck.id === modelId.trim() ? (
              addCheck.ok ? (
                <label className="model-check-confirm">
                  <input
                    type="checkbox"
                    checked={addConfirm}
                    onChange={(event) => setAddConfirm(event.target.checked)}
                  />
                  <span>已验证可用 · 勾选后将该模型加入当前供应商（{addCheck.latencyMs}ms）</span>
                </label>
              ) : (
                <div className="model-catalog-error">{addCheck.detail}</div>
              )
            ) : (
              <p className="model-catalog-note">输入模型 ID 后点击右侧图标测试是否可用；可用后勾选确认即可添加，添加后可在列表中通过设置图标继续配置属性。</p>
            )}
            {error !== '' ? <div className="model-catalog-error">{error}</div> : null}
            <div className="model-settings-actions">
              <button type="button" className="model-catalog-btn" onClick={() => setAddModalOpen(false)}>
                取消
              </button>
              <button
                type="button"
                className="model-catalog-btn is-primary"
                disabled={busy !== '' || addCheck?.ok !== true || addCheck.id !== modelId.trim() || !addConfirm}
                onClick={submitAddModel}
              >
                {busy === 'add' ? '添加中…' : '添加所选模型'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {selectModalOpen ? (
        <div
          className="model-modal-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setSelectModalOpen(false)
          }}
        >
          <div className="model-settings-panel model-modal model-modal-lg" role="dialog" aria-modal="true" aria-label="设置使用模型">
            <div className="model-settings-head">
              <div className="model-settings-title-row">
                <span className="model-settings-title">设置使用模型</span>
                <span className="api-key-manager-count">已选 {selectDraft.length} / {selectAllChips.length} 个</span>
              </div>
              <button type="button" className="model-settings-close" onClick={() => setSelectModalOpen(false)}>
                关闭
              </button>
            </div>
            <p className="model-catalog-note">
              此处展示当前全部模型列表：勾选的模型可被路由与调用，其余模型保留在列表展示但不可用；不勾选并保存时恢复全部模型可用。
            </p>
            <div className="model-select-presets">
              <button type="button" className="model-catalog-btn" onClick={() => setSelectDraft(selectAllChips.map((model) => model.id))}>
                全选
              </button>
              <button type="button" className="model-catalog-btn" onClick={() => setSelectDraft(selectAllChips.filter((model) => model.latest).map((model) => model.id))}>
                每系最新
              </button>
              <button type="button" className="model-catalog-btn" onClick={() => setSelectDraft(selectAllChips.filter((model) => model.isFree).map((model) => model.id))}>
                仅免费
              </button>
              <button type="button" className="model-catalog-btn" onClick={() => setSelectDraft([])}>
                清空
              </button>
            </div>
            {selectLoading ? (
              <div className="model-catalog-empty">正在加载当前全部模型列表…</div>
            ) : (
            <div className="model-select-groups">
              {(selectView?.groups ?? []).map((group) => (
                <div key={group.key} className="model-select-group">
                  <div className="model-catalog-group-title">{group.label}</div>
                  <div className="model-catalog-chips">
                    {group.models.map((model) => {
                      const checked = selectDraft.includes(model.id)
                      return (
                        <button
                          key={model.code}
                          type="button"
                          className={`model-select-chip ${checked ? 'is-selected' : ''}`}
                          onClick={() => toggleSelectDraft(model.id)}
                        >
                          <span className="model-select-check">{checked ? '✓' : ''}</span>
                          <span>{model.settings?.displayName || model.name}</span>
                          <span className="model-catalog-tag is-context">{model.contextLabel}</span>
                          {model.latest ? <span className="model-catalog-tag is-new">每系最新</span> : null}
                          {model.isFree ? <span className="model-catalog-tag is-free">免费</span> : null}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
            )}
            <div className="model-settings-actions">
              <button type="button" className="model-catalog-btn" onClick={() => setSelectModalOpen(false)}>
                取消
              </button>
              <button type="button" className="model-catalog-btn is-primary" disabled={busy !== ''} onClick={applySelection}>
                {busy === 'select' ? '应用中…' : '应用选择'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {testResult !== null && testResult.results.length > 0 ? (
        <div className="model-catalog-test-result">
          {testResult.results.map((item) => (
            <div key={item.id} className={`model-catalog-test-row ${item.ok ? 'is-ok' : 'is-fail'}`}>
              <span className="model-catalog-test-dot" />
              <span className="model-catalog-test-id">{item.id}</span>
              <span>{item.ok ? `通过 · ${item.latencyMs}ms` : `失败 · ${item.detail}`}</span>
            </div>
          ))}
        </div>
      ) : null}

      <div className="model-catalog-manual">
        <div className="model-catalog-meta">
          <span className={`model-catalog-cache-badge ${view?.cached ? 'is-cached' : ''}`}>
            {view?.cached ? '缓存命中' : '未缓存'}
          </span>
          <span>
            模型列表
            {view?.cacheFetchedAt ? ` · 缓存更新于 ${view.cacheFetchedAt}` : ''}
            {view?.cacheTtlSeconds ? ` · 缓存 ${view.cacheTtlSeconds}s` : ''}
            {view?.lastPulledAt ? ` · 上次应用 ${view.lastPulledAt}` : ''}
          </span>
          <button
            type="button"
            className="model-catalog-clear"
            disabled={busy !== ''}
            onClick={clearCache}
          >
            清除缓存
          </button>
        </div>
        <p className="model-catalog-note">
          展示当前供应商抓取到的全部模型，按系列分组；仅「已选用」的模型可用于路由与调用，点击已选用模型旁的设置图标可在弹窗中配置列名、上下文窗口、价格、协议、思考等级、请求头与系统提示词。
        </p>
      </div>
    </div>
  )
}
