import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useOptionalRenderer } from '@pactor-app/ui'
import { csrfFetch } from '../http.js'

interface Envelope<T> {
  success?: boolean
  data?: T
  message?: string
}

interface RouteTemplate {
  id: string
  name: string
  description: string
  badge: string
  strategy: string
  strategyLabel: string
  defaultName: string
  defaultAlias: string
  remark: string
  memberModelCodes: string[]
  exposeMembers: boolean
  tags: string[]
}

interface SmartModelOption {
  code: string
  name: string
  providerName: string
  providerCode: string
  contextLabel: string
  status: string
}

interface SmartCreateResult {
  route: { code: string; name: string }
  summary: string
  generator?: { modelCode: string; modelName: string; providerName: string; auto: boolean }
  interpretation: {
    name: string
    strategyLabel: string
    memberCount: number
    ruleCount: number
  }
}

const MODULE_BASE = '/console'

const EXAMPLES = [
  {
    title: '代码助手',
    text: '创建一个代码助手路由，优先用 Claude 处理编程和代码审查问题，失败时切换到 DeepSeek R1'
  },
  {
    title: '低成本分流',
    text: '做一个月之暗面之外的低成本多模型路由，优先使用 DeepSeek 和 o4-mini，按额度优先调度'
  },
  {
    title: '实时客服',
    text: '创建一个实时客服路由，优先选择响应速度最快的模型，用户发图片时交给 gpt-4o'
  },
  {
    title: '多模型轮流',
    text: '把 gpt-4o 和 Claude Sonnet 4 组成轮流分流路由，带图片时优先 gpt-4o'
  }
]

function withModuleBase(href: string): string {
  if (!href.startsWith('/') || href.startsWith('//')) return href
  if (href === MODULE_BASE || href.startsWith(`${MODULE_BASE}/`)) return href
  return `${MODULE_BASE}${href}`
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

function PlusIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function ChevronIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

function SparklesIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3l1.8 4.6L18.5 9.5l-4.7 1.9L12 16l-1.8-4.6L5.5 9.5l4.7-1.9L12 3Z" />
      <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z" />
      <path d="M5 14l.7 1.6L7.3 16.3l-1.6.7L5 18.6l-.7-1.6L2.7 16.3l1.6-.7L5 14Z" />
    </svg>
  )
}

function SearchIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.2-3.2" />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m5 12.5 4.2 4.2L19 7" />
    </svg>
  )
}

/**
 * Route list header actions:
 * - 「新建路由」split button: main click opens blank editor; caret opens template menu.
 * - 「智能创建」button: modal accepting a natural-language route description.
 */
export function RouteListActions() {
  const renderer = useOptionalRenderer()
  const [menuOpen, setMenuOpen] = useState(false)
  const [templates, setTemplates] = useState<RouteTemplate[]>([])
  const [templatesLoading, setTemplatesLoading] = useState(false)
  const [templatesError, setTemplatesError] = useState('')
  const [smartOpen, setSmartOpen] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [models, setModels] = useState<SmartModelOption[]>([])
  const [modelsLoading, setModelsLoading] = useState(false)
  const [modelsError, setModelsError] = useState('')
  const [selectedModel, setSelectedModel] = useState('auto')
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const [modelSearch, setModelSearch] = useState('')
  const splitRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const modelMenuRef = useRef<HTMLDivElement>(null)
  const modelSearchRef = useRef<HTMLInputElement>(null)

  const navigate = useCallback(
    (href: string): void => {
      const to = withModuleBase(href)
      if (renderer === null) {
        window.location.assign(to)
        return
      }
      void renderer.engine.execute({ action: 'navigate', params: { to } })
    },
    [renderer]
  )

  useEffect(() => {
    let cancelled = false
    setTemplatesLoading(true)
    void requestJson<{ items: RouteTemplate[] }>('/api/d/route-templates')
      .then((res) => {
        if (cancelled) return
        setTemplates(Array.isArray(res.items) ? res.items : [])
        setTemplatesError('')
      })
      .catch((e) => {
        if (cancelled) return
        setTemplatesError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => {
        if (!cancelled) setTemplatesLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setModelsLoading(true)
    void requestJson<{ items: SmartModelOption[] }>('/api/d/route-member-options')
      .then((res) => {
        if (cancelled) return
        setModels((res.items ?? []).filter((item) => item.status === 'enabled'))
        setModelsError('')
      })
      .catch((e) => {
        if (cancelled) return
        setModelsError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => {
        if (!cancelled) setModelsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!menuOpen) return
    const handlePointer = (event: MouseEvent): void => {
      if (splitRef.current !== null && !splitRef.current.contains(event.target as Node)) {
        setMenuOpen(false)
      }
    }
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', handlePointer)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handlePointer)
      document.removeEventListener('keydown', handleKey)
    }
  }, [menuOpen])

  useEffect(() => {
    if (!modelMenuOpen) return
    const handlePointer = (event: MouseEvent): void => {
      if (modelMenuRef.current !== null && !modelMenuRef.current.contains(event.target as Node)) {
        setModelMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handlePointer)
    const timer = window.setTimeout(() => modelSearchRef.current?.focus(), 30)
    return () => {
      document.removeEventListener('mousedown', handlePointer)
      window.clearTimeout(timer)
    }
  }, [modelMenuOpen])

  useEffect(() => {
    if (!smartOpen) return
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      if (modelMenuOpen) {
        setModelMenuOpen(false)
        return
      }
      if (!busy) setSmartOpen(false)
    }
    document.addEventListener('keydown', handleKey)
    const timer = window.setTimeout(() => textareaRef.current?.focus(), 40)
    return () => {
      document.removeEventListener('keydown', handleKey)
      window.clearTimeout(timer)
    }
  }, [smartOpen, busy, modelMenuOpen])

  const closeSmart = (): void => {
    if (busy) return
    setSmartOpen(false)
    setModelMenuOpen(false)
    setError('')
  }

  const submitSmart = (): void => {
    if (busy) return
    const text = prompt.trim()
    if (text === '') {
      setError('请先输入路由需求描述')
      return
    }
    setBusy(true)
    setError('')
    void requestJson<SmartCreateResult>('/api/d/ops/route-smart-create', {
      method: 'POST',
      body: JSON.stringify({ prompt: text, modelCode: selectedModel })
    })
      .then((result) => {
        const code = result?.route?.code
        if (!code) throw new Error('未返回创建结果')
        setSmartOpen(false)
        setModelMenuOpen(false)
        setPrompt('')
        navigate(`/routes/${encodeURIComponent(code)}/edit`)
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => {
        setBusy(false)
      })
  }

  const autoModel = models.find((model) => model.code === 'openai~o4-mini') ?? models[0]
  const selectedModelOption = selectedModel === 'auto'
    ? undefined
    : models.find((model) => model.code === selectedModel)
  const triggerMain = selectedModel === 'auto'
    ? autoModel
      ? `自动 · ${autoModel.providerName} · ${autoModel.name}`
      : '自动 · 系统选择模型'
    : selectedModelOption
      ? `${selectedModelOption.providerName} · ${selectedModelOption.name}`
      : selectedModel
  const searchKeyword = modelSearch.trim().toLowerCase()
  const filteredModels = searchKeyword === ''
    ? models
    : models.filter((model) =>
        `${model.name} ${model.providerName} ${model.code}`.toLowerCase().includes(searchKeyword)
      )
  const pickModel = (code: string): void => {
    setSelectedModel(code)
    setModelMenuOpen(false)
    setModelSearch('')
  }

  return (
    <div className="rl-actions">
      <div className="rl-split" ref={splitRef}>
        <button
          type="button"
          className="rl-btn rl-btn-primary rl-btn-main"
          onClick={() => navigate('/routes/new')}
        >
          <PlusIcon />
          <span>新建路由</span>
        </button>
        <button
          type="button"
          className="rl-btn rl-btn-primary rl-btn-caret"
          aria-label="从模板创建路由"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((prev) => !prev)}
        >
          <ChevronIcon />
        </button>

        {menuOpen ? (
          <div className="rl-menu" role="menu" aria-label="路由模板">
            <div className="rl-menu-head">
              <span>从模板创建</span>
              <span className="rl-menu-hint">选择模板后打开预填的新建页</span>
            </div>
            {templatesLoading ? <div className="rl-menu-state">加载模板中…</div> : null}
            {!templatesLoading && templatesError !== '' ? (
              <div className="rl-menu-state is-error">{templatesError}</div>
            ) : null}
            {!templatesLoading && templatesError === '' && templates.length === 0 ? (
              <div className="rl-menu-state">暂无可用模板</div>
            ) : null}
            {!templatesLoading &&
              templatesError === '' &&
              templates.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  role="menuitem"
                  className="rl-menu-item"
                  onClick={() => {
                    setMenuOpen(false)
                    navigate(`/routes/new?template=${encodeURIComponent(template.id)}`)
                  }}
                >
                  <span className="rl-menu-item-glyph" aria-hidden="true">
                    <SparklesIcon size={13} />
                  </span>
                  <span className="rl-menu-item-body">
                    <span className="rl-menu-item-top">
                      <strong>{template.name}</strong>
                      <span className="rl-menu-badge">{template.badge}</span>
                      <span className="rl-menu-strategy">{template.strategyLabel}</span>
                    </span>
                    <span className="rl-menu-item-desc">{template.description}</span>
                  </span>
                </button>
              ))}
          </div>
        ) : null}
      </div>

      <button
        type="button"
        className="rl-btn rl-btn-outline"
        onClick={() => {
          setError('')
          setModelMenuOpen(false)
          setSmartOpen(true)
        }}
      >
        <SparklesIcon />
        <span>智能创建</span>
      </button>

      {smartOpen ? (
        <div
          className="rl-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeSmart()
          }}
        >
          <div
            className="rl-smart-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rl-smart-title"
          >
            <div className="rl-smart-head">
              <div className="rl-smart-icon" aria-hidden="true">
                <SparklesIcon size={18} />
              </div>
              <div className="rl-smart-headtext">
                <h2 id="rl-smart-title">智能创建路由</h2>
                <p>用自然语言描述场景，自动生成成员、策略与分发规则草稿。</p>
              </div>
              <button type="button" className="rl-modal-close" aria-label="关闭" disabled={busy} onClick={closeSmart}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </div>

            <div className="rl-smart-body">
              <label className="rl-smart-label" htmlFor="rl-smart-prompt">
                描述路由需求
              </label>
              <textarea
                id="rl-smart-prompt"
                ref={textareaRef}
                className="rl-smart-textarea"
                value={prompt}
                rows={5}
                disabled={busy}
                placeholder="例如：创建一个客服对话路由，优先使用成本最低的模型；遇到代码问题交给 Claude，带图片时切到 gpt-4o。"
                onChange={(event) => {
                  setPrompt(event.target.value)
                  if (error !== '') setError('')
                }}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault()
                    submitSmart()
                  }
                }}
              />

              <div className="rl-smart-examples-head">
                <span>试试这些描述</span>
                <span className="rl-smart-kbd">⌘ + Enter 快速生成</span>
              </div>
              <div className="rl-smart-examples">
                {EXAMPLES.map((example) => (
                  <button
                    key={example.title}
                    type="button"
                    className="rl-smart-example"
                    disabled={busy}
                    onClick={() => {
                      setPrompt(example.text)
                      setError('')
                      textareaRef.current?.focus()
                    }}
                  >
                    <strong>{example.title}</strong>
                    <span>{example.text}</span>
                  </button>
                ))}
              </div>

              {error !== '' ? <div className="rl-smart-error">{error}</div> : null}
              <p className="rl-smart-note">系统将使用所选模型解析需求并生成草稿；结果会保存并打开编辑页，你可以继续调整成员与规则。</p>
            </div>

            <div className="rl-smart-footer">
              <div className="rl-smart-model" ref={modelMenuRef}>
                <button
                  type="button"
                  className={`rl-model-trigger ${modelMenuOpen ? 'is-open' : ''}`}
                  aria-haspopup="listbox"
                  aria-expanded={modelMenuOpen}
                  disabled={busy}
                  onClick={() => {
                    setModelMenuOpen((prev) => !prev)
                    setModelSearch('')
                  }}
                >
                  <SparklesIcon size={13} />
                  <span className="rl-model-trigger-main">{triggerMain}</span>
                  <span className="rl-model-trigger-suffix">生成</span>
                  <span className="rl-model-trigger-chevron">
                    <ChevronIcon />
                  </span>
                </button>

                {modelMenuOpen ? (
                  <div className="rl-model-menu" role="listbox" aria-label="选择生成模型">
                    <div className="rl-model-search">
                      <SearchIcon />
                      <input
                        ref={modelSearchRef}
                        value={modelSearch}
                        placeholder="筛选，或输入任意模型 ID..."
                        onChange={(event) => setModelSearch(event.target.value)}
                      />
                      {modelSearch !== '' ? (
                        <button
                          type="button"
                          className="rl-model-search-clear"
                          aria-label="清除搜索"
                          onClick={() => {
                            setModelSearch('')
                            modelSearchRef.current?.focus()
                          }}
                        >
                          ×
                        </button>
                      ) : null}
                    </div>
                    <div className="rl-model-list">
                      {modelsLoading ? <div className="rl-model-empty">加载可用模型…</div> : null}
                      {!modelsLoading && modelsError !== '' ? (
                        <div className="rl-model-empty is-error">{modelsError}</div>
                      ) : null}
                      {!modelsLoading && modelsError === '' ? (
                        <>
                          <button
                            type="button"
                            role="option"
                            aria-selected={selectedModel === 'auto'}
                            className={`rl-model-option ${selectedModel === 'auto' ? 'is-selected' : ''}`}
                            onClick={() => pickModel('auto')}
                          >
                            <span className="rl-model-option-icon is-auto">
                              <SparklesIcon size={13} />
                            </span>
                            <span className="rl-model-option-body">
                              <span className="rl-model-option-line">
                                <span className="rl-model-option-name">自动</span>
                                <span className="rl-model-option-provider">推荐</span>
                              </span>
                              <span className="rl-model-option-code">
                                {autoModel ? `系统默认 · ${autoModel.providerName} · ${autoModel.name}` : '系统选择可用模型'}
                              </span>
                            </span>
                            {selectedModel === 'auto' ? (
                              <span className="rl-model-option-check">
                                <CheckIcon />
                              </span>
                            ) : null}
                          </button>

                          <div className="rl-model-group-title">可用模型 · {filteredModels.length}</div>
                          {filteredModels.length === 0 ? (
                            <div className="rl-model-empty">没有匹配的可用模型</div>
                          ) : (
                            filteredModels.map((model) => {
                              const selected = selectedModel === model.code
                              return (
                                <button
                                  key={model.code}
                                  type="button"
                                  role="option"
                                  aria-selected={selected}
                                  className={`rl-model-option ${selected ? 'is-selected' : ''}`}
                                  onClick={() => pickModel(model.code)}
                                >
                                  <span className="rl-model-option-icon">
                                    {model.providerName.trim().slice(0, 2).toUpperCase()}
                                  </span>
                                  <span className="rl-model-option-body">
                                    <span className="rl-model-option-line">
                                      <span className="rl-model-option-name">{model.name}</span>
                                      <span className="rl-model-option-provider">{model.providerName}</span>
                                    </span>
                                    <span className="rl-model-option-code">{model.code}</span>
                                  </span>
                                  {selected ? (
                                    <span className="rl-model-option-check">
                                      <CheckIcon />
                                    </span>
                                  ) : null}
                                </button>
                              )
                            })
                          )}
                        </>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>
              <div className="rl-smart-footer-actions">
                <button type="button" className="rl-btn" disabled={busy} onClick={closeSmart}>
                  取消
                </button>
                <button
                  type="button"
                  className="rl-btn rl-btn-primary"
                  disabled={busy || prompt.trim() === ''}
                  onClick={submitSmart}
                >
                  {busy ? '正在生成…' : '生成路由草稿'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
