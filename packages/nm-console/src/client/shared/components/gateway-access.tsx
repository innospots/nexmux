import React, { useCallback, useEffect, useRef, useState } from 'react'
import { csrfFetch } from '../http.js'

interface AuthRoute {
  code: string
  name: string
  alias?: string
}

interface ClientDetail {
  code: string
  name: string
  entryUrl?: string
  appKeyId?: string
  externalProtocols?: string[]
  authRoutes?: AuthRoute[]
}

interface ProtocolMeta {
  label: string
  description: string
  path: (model: string) => string
  body: (model: string) => Record<string, unknown>
}

const PROTOCOL_META: Record<string, ProtocolMeta> = {
  'openai-chat': {
    label: 'OpenAI Chat',
    description: 'OpenAI Chat Completions 接口，适用于对话补全。',
    path: () => '/chat/completions',
    body: (model) => ({
      model,
      messages: [{ role: 'user', content: '你好' }]
    })
  },
  'openai-responses': {
    label: 'OpenAI Responses',
    description: 'OpenAI Responses 接口，适用于推理与多模态调用。',
    path: () => '/responses',
    body: (model) => ({
      model,
      input: '你好'
    })
  },
  'openai-embeddings': {
    label: 'OpenAI Embeddings',
    description: 'OpenAI Embeddings 接口，适用于文本向量化。',
    path: () => '/embeddings',
    body: (model) => ({
      model,
      input: 'hello'
    })
  },
  'anthropic-messages': {
    label: 'Anthropic Messages',
    description: 'Anthropic Messages 接口，适配 Claude 系列模型。',
    path: () => '/messages',
    body: (model) => ({
      model,
      max_tokens: 512,
      messages: [{ role: 'user', content: '你好' }]
    })
  },
  'gemini-generate': {
    label: 'Gemini GenerateContent',
    description: 'Gemini GenerateContent 接口，适用于多模态内容生成。',
    path: (model) => `/models/${encodeURIComponent(model || 'model')}:generateContent`,
    body: () => ({
      contents: [{ parts: [{ text: '你好' }] }]
    })
  }
}

const LANGUAGES: Array<{ key: 'curl' | 'python' | 'node'; label: string }> = [
  { key: 'curl', label: 'curl' },
  { key: 'python', label: 'Python' },
  { key: 'node', label: 'Node' }
]

function formatHeaders(url: string, protocol: string, apiKey: string): Record<string, string> {
  if (protocol === 'anthropic-messages') {
    return {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json'
    }
  }
  if (protocol === 'gemini-generate') {
    return {
      'x-goog-api-key': apiKey,
      'content-type': 'application/json'
    }
  }
  void url
  return {
    Authorization: `Bearer ${apiKey}`,
    'content-type': 'application/json'
  }
}

function buildSnippet(
  lang: 'curl' | 'python' | 'node',
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>
): string {
  const bodyJson = JSON.stringify(body, null, 2)
  const headersJson = JSON.stringify(headers, null, 2)
  if (lang === 'curl') {
    const headerLines = Object.entries(headers)
      .map(([key, value]) => `  -H "${key}: ${value}" \\`)
      .join('\n')
    return `curl -X POST "${url}" \\\n${headerLines}\n  -d '${JSON.stringify(body)}'`
  }
  if (lang === 'python') {
    return [
      'import requests',
      '',
      `url = "${url}"`,
      `headers = ${headersJson}`,
      `payload = ${bodyJson}`,
      '',
      'resp = requests.post(url, headers=headers, json=payload)',
      'print(resp.json())'
    ].join('\n')
  }
  return [
    `const res = await fetch("${url}", {`,
    '  method: "POST",',
    `  headers: ${headersJson.replace(/\n/g, '\n  ')},`,
    `  body: JSON.stringify(${bodyJson.replace(/\n/g, '\n  ')})`,
    '});',
    'console.log(await res.json());'
  ].join('\n')
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const el = document.createElement('textarea')
    el.value = text
    el.style.position = 'fixed'
    el.style.opacity = '0'
    document.body.appendChild(el)
    el.select()
    document.execCommand('copy')
    document.body.removeChild(el)
  }
}

function CopyIcon({ copied }: { copied: boolean }) {
  if (copied) {
    return (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 12.5 10 17.5 19 6.5" />
      </svg>
    )
  }
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  )
}

/** Gateway access panel: protocol tabs, copyable Base URL/API key/model and call examples. */
export function GatewayAccess({ code }: { code?: string }) {
  const [detail, setDetail] = useState<ClientDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [protocol, setProtocol] = useState('openai-chat')
  const [model, setModel] = useState('')
  const [lang, setLang] = useState<'curl' | 'python' | 'node'>('curl')
  const [copied, setCopied] = useState('')
  const copiedTimer = useRef<number | null>(null)

  useEffect(() => {
    if (!code) return
    let cancelled = false
    setLoading(true)
    void csrfFetch(`/api/d/clients/${encodeURIComponent(code)}`, { credentials: 'include' })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as { data?: ClientDetail; result?: ClientDetail } & Partial<ClientDetail>
        if (!response.ok) throw new Error('加载网关信息失败')
        const record = body.data ?? body.result ?? (body as ClientDetail)
        if (cancelled) return
        setDetail(record)
        setLoadError('')
        const protocols = Array.isArray(record.externalProtocols) ? record.externalProtocols : []
        if (protocols.length > 0) setProtocol(protocols[0]!)
        const firstModel = (record.authRoutes ?? [])[0]
        setModel(firstModel?.alias || firstModel?.code || '')
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : '加载网关信息失败')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [code])

  useEffect(() => {
    return () => {
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current)
    }
  }, [])

  const markCopied = useCallback((key: string) => {
    setCopied(key)
    if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopied(''), 1600)
  }, [])

  const copyValue = useCallback(
    (key: string, value: string) => {
      if (!value) return
      void copyText(value).then(() => markCopied(key))
    },
    [markCopied]
  )

  if (loading) {
    return <div className="gw-access-state">加载接入信息…</div>
  }
  if (loadError || !detail) {
    return <div className="gw-access-state is-error">{loadError || '加载接入信息失败'}</div>
  }

  const protocols = Array.isArray(detail.externalProtocols) && detail.externalProtocols.length > 0
    ? detail.externalProtocols
    : ['openai-chat']
  const activeProtocol = protocols.includes(protocol) ? protocol : protocols[0]!
  const meta = PROTOCOL_META[activeProtocol] ?? PROTOCOL_META['openai-chat']!
  const models = (detail.authRoutes ?? []).map((route) => ({
    value: route.alias || route.code,
    label: route.alias ? `${route.alias} · ${route.name}` : route.name
  }))
  const activeModel = models.some((item) => item.value === model) ? model : (models[0]?.value ?? 'model')
  const baseUrl = detail.entryUrl ?? `/gw/${detail.code}/v1`
  const requestUrl = `${baseUrl}${meta.path(activeModel)}`
  const apiKey = detail.appKeyId ?? 'YOUR_APP_KEY'
  const headers = formatHeaders(requestUrl, activeProtocol, apiKey)
  const snippet = buildSnippet(lang, requestUrl, headers, meta.body(activeModel))

  return (
    <div className="gw-access">
      <div className="gw-access-row">
        <div className="gw-access-label">API</div>
        <div className="gw-access-body">
          <div className="gw-access-tabs" role="tablist" aria-label="对外协议">
            {protocols.map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={item === activeProtocol}
                className={`gw-access-tab ${item === activeProtocol ? 'is-active' : ''}`}
                onClick={() => setProtocol(item)}
              >
                {(PROTOCOL_META[item] ?? { label: item }).label}
              </button>
            ))}
          </div>
          <div className="gw-access-desc">{meta.description}</div>
        </div>
      </div>

      <div className="gw-access-row">
        <div className="gw-access-label">Base URL</div>
        <div className="gw-access-body">
          <div className="gw-access-value">
            <code className="gw-access-code">{baseUrl}</code>
            <button
              type="button"
              className={`gw-access-copy ${copied === 'base' ? 'is-copied' : ''}`}
              aria-label="复制 Base URL"
              title="复制 Base URL"
              onClick={() => copyValue('base', baseUrl)}
            >
              <CopyIcon copied={copied === 'base'} />
            </button>
          </div>
          <div className="gw-access-desc">请求地址：{requestUrl}</div>
        </div>
      </div>

      <div className="gw-access-row">
        <div className="gw-access-label">API 密钥</div>
        <div className="gw-access-body">
          <div className="gw-access-value">
            <code className="gw-access-code">{apiKey}</code>
            <button
              type="button"
              className={`gw-access-copy ${copied === 'key' ? 'is-copied' : ''}`}
              aria-label="复制 API 密钥"
              title="复制 API 密钥"
              onClick={() => copyValue('key', apiKey)}
            >
              <CopyIcon copied={copied === 'key'} />
            </button>
          </div>
          <div className="gw-access-desc">填写网关 AppKey 标识；实际调用鉴权使用对应的 AppKey Secret。</div>
        </div>
      </div>

      <div className="gw-access-row">
        <div className="gw-access-label">模型</div>
        <div className="gw-access-body">
          <div className="gw-access-value">
            <select
              className="gw-access-select"
              value={activeModel}
              onChange={(event) => setModel(event.target.value)}
              aria-label="选择模型"
            >
              {models.length === 0 ? <option value="model">model</option> : null}
              {models.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={`gw-access-copy ${copied === 'model' ? 'is-copied' : ''}`}
              aria-label="复制模型名称"
              title="复制模型名称"
              onClick={() => copyValue('model', activeModel)}
            >
              <CopyIcon copied={copied === 'model'} />
            </button>
          </div>
          <div className="gw-access-desc">调用时填写授权路由的对外模型 ID。</div>
        </div>
      </div>

      <div className="gw-access-row">
        <div className="gw-access-label">示例</div>
        <div className="gw-access-body">
          <div className="gw-access-tabs" role="tablist" aria-label="示例语言">
            {LANGUAGES.map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={lang === item.key}
                className={`gw-access-tab ${lang === item.key ? 'is-active' : ''}`}
                onClick={() => setLang(item.key)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="gw-access-codeblock">
            <button
              type="button"
              className={`gw-access-code-copy ${copied === 'code' ? 'is-copied' : ''}`}
              aria-label="复制调用示例"
              title="复制调用示例"
              onClick={() => copyValue('code', snippet)}
            >
              <CopyIcon copied={copied === 'code'} />
              <span>{copied === 'code' ? '已复制' : '复制'}</span>
            </button>
            <pre>{snippet}</pre>
          </div>
        </div>
      </div>
    </div>
  )
}
