import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useOptionalRenderer } from '@pactor-app/ui'
import { ProviderIconPicker } from './provider-icon-picker.js'

interface Envelope<T> {
  success?: boolean
  data?: T
  message?: string
}

interface QuickTestResult {
  ok: boolean
  protocolOk: boolean
  keyOk: boolean
  modelOk: boolean
  protocol: string
  protocolLabel: string
  model: string
  latencyMs: number
  detail: string
}

interface ModelDiscovery {
  items: Array<{ id: string; name: string }>
  protocol: string
  protocolLabel: string
  detail: string
}

interface CheckItem {
  key: 'protocol' | 'key' | 'model'
  label: string
  ok: boolean
  detail: string
}

interface VerificationState {
  running: boolean
  ok: boolean
  checks: CheckItem[]
  latencyMs: number
}

const PROTOCOLS = [
  { value: 'openai-completions', label: 'OpenAI 兼容' },
  { value: 'openai-responses', label: 'OpenAI Responses' },
  { value: 'anthropic-messages', label: 'Anthropic 兼容' },
  { value: 'google-generative-ai', label: 'Gemini 兼容' },
  { value: 'typesafe-system-one', label: 'System One' },
]

const MODULE_BASE = '/console'

function withModuleBase(href: string): string {
  if (!href.startsWith('/') || href.startsWith('//')) return href
  if (href === MODULE_BASE || href.startsWith(`${MODULE_BASE}/`)) return href
  return `${MODULE_BASE}${href}`
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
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

function parseModels(text: string): string[] {
  return [...new Set(text.split(/[,，\n]/).map((item) => item.trim()).filter(Boolean))]
}

/**
 * Step-based quick provider onboarding:
 * 1) basic info + explicit protocol check; 2) API key + icon;
 * 3) model selection; 4) automatic self-verification before submit.
 */
export function ProviderQuickCreate() {
  const renderer = useOptionalRenderer()
  const [displayName, setDisplayName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [protocol, setProtocol] = useState('openai-completions')
  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [keyName, setKeyName] = useState('')
  const [icon, setIcon] = useState('sparkles')
  const [protocolCheck, setProtocolCheck] = useState<{ ok: boolean; detail: string } | null>(null)
  const [discovered, setDiscovered] = useState<string[]>([])
  const [selectedModels, setSelectedModels] = useState<string[]>([])
  const [manualModel, setManualModel] = useState('')
  const [modelsStatus, setModelsStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle')
  const [modelsError, setModelsError] = useState('')
  const [verification, setVerification] = useState<VerificationState | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const autoVerifiedKey = useRef('')

  // Reset protocol check and verification when connection inputs change.
  useEffect(() => {
    setProtocolCheck(null)
    setVerification(null)
    autoVerifiedKey.current = ''
  }, [baseUrl, apiKey, protocol])

  useEffect(() => {
    setDiscovered([])
    setSelectedModels([])
    setManualModel('')
    setModelsStatus('idle')
    setModelsError('')
  }, [baseUrl, apiKey, protocol])

  const selectedSet = new Set(selectedModels)

  const runProtocolCheck = (): void => {
    const run = async (): Promise<void> => {
      if (baseUrl.trim() === '') {
        setError('请先填写 Base URL，再进行协议检查')
        return
      }
      setBusy('protocol')
      setError('')
      try {
        const result = await requestJson<{ protocol: string; label: string; detail: string }>(
          '/api/d/ops/provider-detect-protocol',
          { method: 'POST', body: JSON.stringify({ baseUrl: baseUrl.trim() }) },
        )
        setProtocol(result.protocol)
        setProtocolCheck({ ok: true, detail: `${result.detail}（${result.label}）` })
      } catch (e) {
        setProtocolCheck({ ok: false, detail: e instanceof Error ? e.message : String(e) })
      } finally {
        setBusy('')
      }
    }
    void run()
  }

  const discoverModels = (): void => {
    const run = async (): Promise<void> => {
      if (baseUrl.trim() === '') {
        setModelsError('请先填写 Base URL')
        setModelsStatus('error')
        return
      }
      if (apiKey.trim() === '') {
        setModelsError('请先填写 API Key，再获取模型列表')
        setModelsStatus('error')
        return
      }
      setBusy('models')
      setModelsStatus('loading')
      setModelsError('')
      try {
        const result = await requestJson<ModelDiscovery>('/api/d/ops/provider-discover-models', {
          method: 'POST',
          body: JSON.stringify({ baseUrl: baseUrl.trim(), protocol, apiKey: apiKey.trim() }),
        })
        const ids = result.items.map((item) => item.id)
        setDiscovered(ids)
        setSelectedModels(ids)
        setModelsStatus('done')
      } catch (e) {
        setModelsError(e instanceof Error ? e.message : String(e))
        setModelsStatus('error')
      } finally {
        setBusy('')
      }
    }
    void run()
  }

  const toggleModel = (id: string): void => {
    setSelectedModels((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const addManualModel = (): void => {
    const id = manualModel.trim()
    if (id === '') return
    if (!discovered.includes(id)) setDiscovered((prev) => [...prev, id])
    if (!selectedSet.has(id)) setSelectedModels((prev) => [...prev, id])
    setManualModel('')
    if (modelsStatus !== 'done') setModelsStatus('done')
  }

  const runVerification = useCallback(async (): Promise<VerificationState | null> => {
    if (baseUrl.trim() === '' || apiKey.trim() === '' || selectedModels.length === 0) {
      return null
    }
    setVerification({ running: true, ok: false, checks: [], latencyMs: 0 })
    try {
      const modelsToTest = selectedModels
      const results = await Promise.all(
        modelsToTest.map((model) =>
          requestJson<QuickTestResult>('/api/d/ops/provider-quick-test', {
            method: 'POST',
            body: JSON.stringify({
              baseUrl: baseUrl.trim(),
              protocol,
              apiKey: apiKey.trim(),
              model,
            }),
          }),
        ),
      )
      const first = results[0]!
      const protocolOk = results.every((item) => item.protocolOk)
      const keyOk = results.every((item) => item.keyOk)
      const failedModels = results.filter((item) => !item.modelOk).map((item) => item.model)
      const checks: CheckItem[] = [
        {
          key: 'protocol',
          label: '协议检查',
          ok: protocolOk,
          detail: protocolOk
            ? `${first.protocolLabel}（${first.protocol}）`
            : 'Base URL 或协议无效',
        },
        {
          key: 'key',
          label: 'API Key 校验',
          ok: keyOk,
          detail: keyOk ? '凭证有效，可通过上游鉴权' : 'API Key 无效，请检查密钥',
        },
        {
          key: 'model',
          label: `模型可用性（${modelsToTest.length} 个）`,
          ok: results.every((item) => item.modelOk),
          detail:
            failedModels.length === 0
              ? `已选 ${modelsToTest.length} 个模型全部可用`
              : `不可用模型：${failedModels.join('、')}`,
        },
      ]
      const state: VerificationState = {
        running: false,
        ok: checks.every((check) => check.ok),
        checks,
        latencyMs: first.latencyMs,
      }
      setVerification(state)
      return state
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e)
      const state: VerificationState = {
        running: false,
        ok: false,
        checks: [{ key: 'key', label: '自验证请求', ok: false, detail }],
        latencyMs: 0,
      }
      setVerification(state)
      return state
    }
  }, [baseUrl, apiKey, protocol, selectedModels])

  // Automatic self-verification once protocol/base URL, API key and models are ready.
  useEffect(() => {
    if (baseUrl.trim() === '' || apiKey.trim() === '' || selectedModels.length === 0) {
      setVerification(null)
      autoVerifiedKey.current = ''
      return
    }
    const signature = [baseUrl, protocol, apiKey, selectedModels.join(',')].join('|')
    if (autoVerifiedKey.current === signature) return
    const timer = window.setTimeout(() => {
      autoVerifiedKey.current = signature
      void runVerification()
    }, 450)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseUrl, protocol, apiKey, selectedModels.join(',')])

  const submit = (): void => {
    const run = async (): Promise<void> => {
      if (displayName.trim() === '') {
        setError('请填写供应商名称')
        return
      }
      if (baseUrl.trim() === '') {
        setError('请填写 Base URL')
        return
      }
      if (apiKey.trim() === '') {
        setError('请填写 API Key')
        return
      }
      // Validation provides reference only; saving must remain possible even when
      // verification is incomplete or failed (e.g. transient network issues).
      setBusy('submit')
      setError('')
      try {
        const created = await requestJson<{ code: string }>('/api/d/ops/provider-create', {
          method: 'POST',
          body: JSON.stringify({
            displayName: displayName.trim(),
            baseUrl: baseUrl.trim(),
            defaultProtocol: protocol,
            providerType: 'CUSTOM',
            icon,
            apiKey: apiKey.trim(),
            models: selectedModels.join(', '),
            description: keyName.trim() !== '' ? `密钥名称：${keyName.trim()}` : '',
          }),
        })
        const to = withModuleBase(`/providers/${created.code}`)
        if (renderer === null) {
          window.location.assign(to)
          return
        }
        void renderer.engine.execute({ action: 'navigate', params: { to } })
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy('')
      }
    }
    void run()
  }

  const goBack = (): void => {
    const to = withModuleBase('/providers')
    if (renderer === null) {
      window.location.assign(to)
      return
    }
    void renderer.engine.execute({ action: 'navigate', params: { to } })
  }

  const verifyReady = verification?.ok === true && !verification.running
  const verifying = verification?.running === true

  return (
    <div className="quick-provider">
      <section className="quick-step">
        <div className="quick-step-head">
          <span className="quick-step-num">1</span>
          <div>
            <div className="quick-step-title">基础信息与协议</div>
            <div className="quick-step-desc">填写名称与 Base URL；选择或检测上游协议</div>
          </div>
        </div>
        <div className="quick-step-body">
          <div className="quick-field">
            <label className="quick-field-label" htmlFor="quick-provider-name">名称</label>
            <input
              id="quick-provider-name"
              className="quick-provider-input"
              value={displayName}
              placeholder="例如 My Relay"
              onChange={(event) => {
                setDisplayName(event.target.value)
                if (error !== '') setError('')
              }}
            />
          </div>
          <div className="quick-field">
            <span className="quick-field-label">Base URL</span>
            <div className="quick-provider-protocols">
              {PROTOCOLS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={`quick-provider-protocol ${protocol === item.value ? 'is-active' : ''}`}
                  onClick={() => setProtocol(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="quick-url-row">
              <input
                className="quick-provider-input"
                value={baseUrl}
                placeholder="https://.../v1"
                onChange={(event) => {
                  setBaseUrl(event.target.value)
                  if (error !== '') setError('')
                }}
              />
              <button type="button" className="quick-check-btn" disabled={busy === 'protocol'} onClick={runProtocolCheck}>
                {busy === 'protocol' ? '检查中…' : '协议检查'}
              </button>
            </div>
            {protocolCheck !== null ? (
              <div className={`quick-inline-result ${protocolCheck.ok ? 'is-ok' : 'is-fail'}`}>
                <span>{protocolCheck.ok ? '✓' : '✕'}</span>
                <span>{protocolCheck.detail}</span>
              </div>
            ) : (
              <div className="quick-field-hint">填写 URL 后点击「协议检查」，自动识别并切换可用协议。</div>
            )}
          </div>
        </div>
      </section>

      <section className="quick-step">
        <div className="quick-step-head">
          <span className="quick-step-num">2</span>
          <div>
            <div className="quick-step-title">供应商密钥与图标</div>
            <div className="quick-step-desc">添加 API Key，并选择供应商图标</div>
          </div>
        </div>
        <div className="quick-step-body">
          <div className="quick-field">
            <span className="quick-field-label">API 密钥</span>
            <div className="quick-secret-row">
              <input
                className="quick-provider-input"
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                placeholder="粘贴 API 密钥"
                onChange={(event) => {
                  setApiKey(event.target.value)
                  if (error !== '') setError('')
                }}
              />
              <button type="button" className="quick-show-btn" onClick={() => setShowKey((prev) => !prev)}>
                {showKey ? '隐藏' : '显示'}
              </button>
            </div>
            <input
              className="quick-provider-input"
              value={keyName}
              placeholder="名称（可选），例如 团队"
              onChange={(event) => setKeyName(event.target.value)}
            />
          </div>
          <div className="quick-field">
            <span className="quick-field-label">图标</span>
            <ProviderIconPicker value={icon} onChange={setIcon} baseUrl={baseUrl} />
          </div>
        </div>
      </section>

      <section className="quick-step">
        <div className="quick-step-head">
          <span className="quick-step-num">3</span>
          <div>
            <div className="quick-step-title">模型选择</div>
            <div className="quick-step-desc">获取该供应商的模型列表，选择需要接入的模型</div>
          </div>
        </div>
        <div className="quick-step-body">
          <div className="quick-models-toolbar">
            <button
              type="button"
              className="quick-provider-btn"
              disabled={busy === 'models' || modelsStatus === 'loading'}
              onClick={discoverModels}
            >
              {modelsStatus === 'loading' ? '获取中…' : discovered.length > 0 ? '重新获取模型列表' : '获取模型列表'}
            </button>
            <span className="quick-models-count">已选 {selectedModels.length} / {discovered.length} 个模型</span>
          </div>

          {modelsStatus === 'error' ? <div className="quick-provider-error">{modelsError}</div> : null}

          {discovered.length > 0 ? (
            <div className="quick-models-grid">
              {discovered.map((id) => (
                <button
                  key={id}
                  type="button"
                  className={`quick-provider-model-chip ${selectedSet.has(id) ? 'is-selected' : ''}`}
                  onClick={() => toggleModel(id)}
                >
                  <span className="model-select-check">{selectedSet.has(id) ? '✓' : ''}</span>
                  <span>{id}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="quick-models-empty">
              {modelsStatus === 'loading' ? '正在从供应商获取最新模型列表…' : '尚未获取模型，点击「获取模型列表」自动发现，也可在下方手动添加模型 ID。'}
            </div>
          )}

          <div className="quick-manual-model">
            <input
              className="quick-provider-input"
              value={manualModel}
              placeholder="手动添加模型 ID，例如 gpt-5.5"
              onChange={(event) => setManualModel(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') addManualModel()
              }}
            />
            <button type="button" className="quick-provider-btn" onClick={addManualModel}>
              + 添加模型
            </button>
          </div>
        </div>
      </section>

      <section className={`quick-step ${verifyReady ? 'is-verified' : ''}`}>
        <div className="quick-step-head">
          <span className="quick-step-num">4</span>
          <div>
            <div className="quick-step-title">自验证</div>
            <div className="quick-step-desc">选择模型后自动验证协议、API Key 与已选模型是否可用</div>
          </div>
          <button
            type="button"
            className="quick-reverify-btn"
            disabled={verifying || baseUrl.trim() === '' || apiKey.trim() === '' || selectedModels.length === 0}
            onClick={() => {
              autoVerifiedKey.current = [baseUrl, protocol, apiKey, selectedModels.join(',')].join('|')
              void runVerification()
            }}
          >
            {verifying ? '验证中…' : '重新自验证'}
          </button>
        </div>
        <div className="quick-step-body">
          {verification === null || verification.checks.length === 0 ? (
            <div className="quick-verify-placeholder">
              {verifying
                ? '正在验证所选模型…'
                : selectedModels.length === 0
                  ? '完成第 1～3 步后自动开始自验证：协议检查 → API Key 校验 → 模型可用性测试。'
                  : '准备自验证…'}
            </div>
          ) : (
            <div className={`quick-verify-panel ${verification.ok ? 'is-ok' : 'is-fail'}`}>
              <div className="quick-verify-head">
                <span className={`quick-verify-badge ${verification.ok ? 'is-ok' : 'is-fail'}`}>
                  {verification.ok ? '自验证通过' : '自验证未通过'}
                </span>
                {verification.ok ? <span className="quick-provider-latency">{verification.latencyMs}ms</span> : null}
              </div>
              <div className="quick-verify-checks">
                {verification.checks.map((check) => (
                  <div key={check.key} className={`quick-verify-row ${check.ok ? 'is-ok' : 'is-fail'}`}>
                    <span className="quick-verify-icon">{check.ok ? '✓' : '✕'}</span>
                    <span className="quick-verify-label">{check.label}</span>
                    <span className="quick-verify-detail">{check.detail}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {error !== '' ? <div className="quick-provider-error">{error}</div> : null}

      <div className="quick-provider-actions">
        <span className="quick-submit-hint">
          {verifyReady
            ? '自验证已通过，可直接保存并接入供应商。'
            : '自验证仅提供结果参考；未验证或验证失败时仍可保存并接入供应商。'}
        </span>
        <button type="button" className="quick-provider-cancel" onClick={goBack}>
          取消
        </button>
        <button
          type="button"
          className="quick-provider-submit"
          disabled={busy !== ''}
          onClick={submit}
        >
          {busy === 'submit' ? '接入中…' : '保存并接入'}
        </button>
      </div>
    </div>
  )
}
