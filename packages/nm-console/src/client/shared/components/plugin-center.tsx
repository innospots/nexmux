import React, { useCallback, useEffect, useState } from 'react'
import { csrfFetch } from '../http.js'

interface JsonSchema {
  type?: string
  properties?: Record<string, JsonSchema>
  required?: string[]
  enum?: unknown[]
  default?: unknown
  description?: string
  format?: string
  items?: JsonSchema
}

interface SetupSchemaItem {
  id: string
  configSchema?: JsonSchema
  setupSchema?: JsonSchema
  auth?: {
    methods?: string[]
    apiKey?: { headerName?: string; description?: string }
    oauth?: Record<string, unknown>
  }
}

interface PluginItem {
  id: string
  name: string
  version: string
  description: string | null
  kind: string
  status: string
  error: string | null
  digest: string
  authMethods: string[]
  tools: number
  promptSkills: number
  adapters: number
  config?: Record<string, unknown>
  secretKeys?: string[]
  auth: Record<string, unknown> | null
}

interface ToolItem {
  name: string
  qualifiedName: string
  kind: 'tool' | 'promptSkill' | string
  description?: string
  pluginId: string
  pluginName?: string
  inputSchema?: JsonSchema
}

interface LockData {
  registryAvailable?: boolean
  verified?: boolean
  lockError?: string
  entries?: Array<{ id: string; status: string; lockedVersion?: string | null; actualVersion?: string | null }>
  drift?: Array<{ id: string; status: string }>
}

interface Envelope<T> {
  success?: boolean
  data?: T
  message?: string
}

interface InstallSource {
  type: 'local' | 'npm' | 'git'
  path?: string
  package?: string
  version?: string
  url?: string
  ref?: string
  subdir?: string
}

async function readJson<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as Envelope<T> & T
  if (!response.ok) throw new Error(body.message || `HTTP ${response.status}`)
  return body && typeof body === 'object' && body.success === true && 'data' in body ? (body.data as T) : (body as T)
}

async function callJson<T>(url: string, method: string, body?: unknown): Promise<T> {
  const response = await csrfFetch(url, {
    method,
    credentials: 'include',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  })
  return readJson<T>(response)
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function isSecretProperty(key: string, prop: JsonSchema): boolean {
  return prop.format === 'secret' || prop.format === 'password' || /^(apiKey|clientSecret|accessToken|refreshToken|password|token)$/i.test(key)
}

function formatFieldValue(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value, null, 2)
}

function parseFieldValue(key: string, prop: JsonSchema, raw: string): unknown {
  const trimmed = raw.trim()
  if (prop.type === 'array' && prop.items?.type !== 'object') {
    return trimmed === '' ? [] : [...new Set(trimmed.split(/[,，\n]/).map((item) => item.trim()).filter(Boolean))]
  }
  if (prop.type === 'object' || prop.type === 'array') {
    try {
      return JSON.parse(trimmed)
    } catch {
      throw new Error(`字段 ${key} 不是有效 JSON`)
    }
  }
  if (prop.type === 'integer' || prop.type === 'number') {
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed)) throw new Error(`字段 ${key} 必须是数字`)
    return parsed
  }
  if (prop.type === 'boolean') return trimmed === 'true' || trimmed === '1'
  if (prop.enum !== undefined) {
    const matched = prop.enum.find((item) => String(item) === trimmed)
    return matched ?? trimmed
  }
  return raw
}

function emptySource(type: 'local' | 'npm' | 'git'): InstallSource {
  return type === 'local' ? { type, path: '' } : type === 'npm' ? { type, package: '', version: '' } : { type, url: '', ref: '' }
}

/** Plugin center: lifecycle, configuration, authorization, diagnostics and tool/skill debug. */
export function PluginCenter() {
  const [plugins, setPlugins] = useState<PluginItem[]>([])
  const [tools, setTools] = useState<ToolItem[]>([])
  const [schemas, setSchemas] = useState<Record<string, SetupSchemaItem>>({})
  const [lock, setLock] = useState<LockData>({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [installOpen, setInstallOpen] = useState(false)
  const [installMode, setInstallMode] = useState<'install' | 'upgrade'>('install')
  const [upgradeId, setUpgradeId] = useState('')
  const [sourceType, setSourceType] = useState<'local' | 'npm' | 'git'>('local')
  const [source, setSource] = useState<InstallSource>(emptySource('local'))

  const [editorId, setEditorId] = useState('')
  const [configValues, setConfigValues] = useState<Record<string, string>>({})
  const [secretValues, setSecretValues] = useState<Record<string, string>>({})
  const [authApiKey, setAuthApiKey] = useState('')
  const [oauthClientId, setOauthClientId] = useState('')
  const [oauthClientSecret, setOauthClientSecret] = useState('')
  const [oauthRedirectUri, setOauthRedirectUri] = useState('')
  const [oauthState, setOauthState] = useState('')
  const [oauthCode, setOauthCode] = useState('')
  const [oauthResult, setOauthResult] = useState<Record<string, unknown> | null>(null)
  const [rotateApiKey, setRotateApiKey] = useState('')

  const [debugTarget, setDebugTarget] = useState<string>('')
  const [debugInput, setDebugInput] = useState('{}')
  const [debugResult, setDebugResult] = useState('')
  const [debugError, setDebugError] = useState('')

  const load = useCallback(async () => {
    try {
      setError('')
      const [pluginResponse, toolResponse, lockResponse] = await Promise.all([
        fetch('/api/d/plugins'),
        fetch('/api/d/tools'),
        fetch('/api/d/plugins/lock')
      ])
      const pluginBody = await readJson<{ items: PluginItem[]; setupSchemas?: SetupSchemaItem[] }>(pluginResponse)
      const toolBody = await readJson<{ items: ToolItem[] }>(toolResponse)
      const lockBody = await readJson<LockData>(lockResponse)
      setPlugins(pluginBody.items ?? [])
      setTools(toolBody.items ?? [])
      setSchemas(Object.fromEntries((pluginBody.setupSchemas ?? []).map((item) => [item.id, item])))
      setLock(lockBody)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const runAction = async (key: string, action: () => Promise<void>): Promise<void> => {
    setBusy(key)
    setError('')
    setNotice('')
    try {
      await action()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy('')
    }
  }

  const toggle = (plugin: PluginItem): Promise<void> => {
    const action = plugin.status === 'DISABLED' ? 'enable' : 'disable'
    return runAction(plugin.id, async () => {
      await callJson(`/api/d/plugins/${encodeURIComponent(plugin.id)}/${action}`, 'POST', {})
      await load()
    })
  }

  const openEditor = (plugin: PluginItem): void => {
    if (editorId === plugin.id) {
      setEditorId('')
      return
    }
    const schema = schemas[plugin.id]?.setupSchema ?? schemas[plugin.id]?.configSchema
    const stored = plugin.config ?? {}
    const config: Record<string, string> = {}
    const secrets: Record<string, string> = {}
    for (const [key, prop] of Object.entries(schema?.properties ?? {})) {
      if (isSecretProperty(key, prop)) {
        secrets[key] = ''
      } else {
        config[key] = formatFieldValue(stored[key] !== undefined ? stored[key] : prop.default)
      }
    }
    setConfigValues(config)
    setSecretValues(secrets)
    setAuthApiKey('')
    setOauthClientId('')
    setOauthClientSecret('')
    setOauthRedirectUri('')
    setOauthState('')
    setOauthCode('')
    setOauthResult(null)
    setRotateApiKey('')
    setNotice('')
    setError('')
    setEditorId(plugin.id)
  }

  const submitSetup = (pluginId: string): Promise<void> => {
    const schema = schemas[pluginId]?.setupSchema ?? schemas[pluginId]?.configSchema
    return runAction(`setup:${pluginId}`, async () => {
      const config: Record<string, unknown> = {}
      const secrets: Record<string, string> = {}
      for (const [key, prop] of Object.entries(schema?.properties ?? {})) {
        if (isSecretProperty(key, prop)) {
          const value = (secretValues[key] ?? '').trim()
          if (value !== '') secrets[key] = value
          continue
        }
        const raw = configValues[key] ?? ''
        if (raw.trim() === '') continue
        config[key] = parseFieldValue(key, prop, raw)
      }
      await callJson(`/api/d/plugins/${encodeURIComponent(pluginId)}/setup`, 'POST', {
        config,
        ...(Object.keys(secrets).length > 0 ? { secrets } : {})
      })
      setNotice('插件配置已保存')
      await load()
    })
  }

  const authorizeApiKey = (pluginId: string): Promise<void> =>
    runAction(`authorize:${pluginId}`, async () => {
      if (authApiKey.trim() === '') throw new Error('请输入 API Key')
      await callJson(`/api/d/plugins/${encodeURIComponent(pluginId)}/authorize`, 'POST', {
        method: 'apiKey',
        apiKey: authApiKey.trim()
      })
      setAuthApiKey('')
      setNotice('API Key 授权成功')
      await load()
    })

  const startOAuth = (pluginId: string, method: 'oauth2' | 'device_code'): Promise<void> =>
    runAction(`oauth:${pluginId}`, async () => {
      const result = await callJson<Record<string, unknown>>(
        `/api/d/plugins/${encodeURIComponent(pluginId)}/oauth/start`,
        'POST',
        {
          method,
          ...(oauthClientId.trim() !== '' ? { clientId: oauthClientId.trim() } : {}),
          ...(oauthClientSecret.trim() !== '' ? { clientSecret: oauthClientSecret.trim() } : {}),
          ...(oauthRedirectUri.trim() !== '' ? { redirectUri: oauthRedirectUri.trim() } : {})
        }
      )
      setOauthResult(result)
      if (typeof result.state === 'string') setOauthState(result.state)
      setNotice(
        result.kind === 'device_code'
          ? '设备码授权已启动，请在授权页完成验证后轮询状态'
          : 'OAuth 授权链接已生成，完成授权后粘贴回调 code'
      )
    })

  const completeOAuth = (pluginId: string): Promise<void> =>
    runAction(`oauth-callback:${pluginId}`, async () => {
      await callJson(`/api/d/plugins/${encodeURIComponent(pluginId)}/oauth/callback`, 'POST', {
        code: oauthCode.trim(),
        state: oauthState.trim(),
        ...(oauthClientSecret.trim() !== '' ? { clientSecret: oauthClientSecret.trim() } : {})
      })
      setOauthCode('')
      setOauthResult(null)
      setNotice('OAuth 授权完成')
      await load()
    })

  const pollDeviceCode = (pluginId: string): Promise<void> =>
    runAction(`oauth-poll:${pluginId}`, async () => {
      const result = await callJson<Record<string, unknown>>(
        `/api/d/plugins/${encodeURIComponent(pluginId)}/oauth/poll`,
        'POST',
        { ...(oauthClientSecret.trim() !== '' ? { clientSecret: oauthClientSecret.trim() } : {}) }
      )
      setOauthResult(result)
      if (result.status === 'authorized') {
        setNotice('设备码授权完成')
        await load()
      } else {
        setNotice(`设备码状态：${String(result.status ?? 'unknown')}`)
      }
    })

  const refreshAuth = (pluginId: string): Promise<void> =>
    runAction(`refresh:${pluginId}`, async () => {
      await callJson(`/api/d/plugins/${encodeURIComponent(pluginId)}/refresh`, 'POST', {
        ...(oauthClientSecret.trim() !== '' ? { clientSecret: oauthClientSecret.trim() } : {})
      })
      setNotice('OAuth Token 已刷新')
      await load()
    })

  const revokeAuth = (pluginId: string): Promise<void> =>
    runAction(`revoke:${pluginId}`, async () => {
      await callJson(`/api/d/plugins/${encodeURIComponent(pluginId)}/revoke`, 'POST', {})
      setNotice('插件授权已吊销')
      await load()
    })

  const rotateKey = (pluginId: string): Promise<void> =>
    runAction(`rotate:${pluginId}`, async () => {
      if (rotateApiKey.trim() === '') throw new Error('请输入新的 API Key')
      await callJson(`/api/d/plugins/${encodeURIComponent(pluginId)}/api-key/rotate`, 'POST', {
        apiKey: rotateApiKey.trim()
      })
      setRotateApiKey('')
      setNotice('插件 API Key 已轮换')
      await load()
    })

  const openInstall = (mode: 'install' | 'upgrade', pluginId = ''): void => {
    setInstallMode(mode)
    setUpgradeId(pluginId)
    setSourceType('local')
    setSource(emptySource('local'))
    setError('')
    setNotice('')
    setInstallOpen(true)
  }

  const submitSource = (): Promise<void> =>
    runAction('install', async () => {
      const payload: InstallSource = { ...source, type: sourceType }
      if (sourceType === 'local' && (payload.path ?? '').trim() === '') throw new Error('请输入本地插件目录路径')
      if (sourceType === 'npm' && ((payload.package ?? '').trim() === '' || (payload.version ?? '').trim() === '')) {
        throw new Error('请输入 NPM 包名与精确版本（x.y.z）')
      }
      if (sourceType === 'git' && ((payload.url ?? '').trim() === '' || (payload.ref ?? '').trim() === '')) {
        throw new Error('请输入 Git 地址与固定 commit/tag')
      }
      if (sourceType === 'git' && (payload.subdir ?? '').trim() === '') delete payload.subdir
      const result =
        installMode === 'upgrade'
          ? await callJson<{ action?: string; version?: string }>(
              `/api/d/plugins/${encodeURIComponent(upgradeId)}/upgrade`,
              'POST',
              { source: payload }
            )
          : await callJson<{ pluginId?: string; action?: string; version?: string }>('/api/d/plugins/install', 'POST', {
              source: payload
            })
      setInstallOpen(false)
      setNotice(
        `插件${result.action === 'upgraded' ? '升级' : '安装'}完成${result.version !== undefined ? `：v${result.version}` : ''}，请刷新或重载插件`
      )
      await load()
    })

  const uninstall = (pluginId: string): Promise<void> => {
    if (!window.confirm(`确认卸载插件 ${pluginId}？此操作会清理插件实例配置且不可恢复。`)) return Promise.resolve()
    return runAction(`uninstall:${pluginId}`, async () => {
      await callJson(`/api/d/plugins/${encodeURIComponent(pluginId)}/uninstall`, 'POST', {})
      if (editorId === pluginId) setEditorId('')
      setNotice('插件已卸载')
      await load()
    })
  }

  const reloadPlugins = (): Promise<void> =>
    runAction('reload', async () => {
      await callJson('/api/d/plugins/reload', 'POST', {})
      setNotice('插件已重载')
      await load()
    })

  const runDebug = (item: ToolItem): Promise<void> =>
    runAction(`debug:${item.qualifiedName}`, async () => {
      let parsed: unknown
      try {
        parsed = JSON.parse(debugInput.trim() === '' ? '{}' : debugInput)
      } catch {
        throw new Error('调试输入不是有效 JSON')
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('调试输入必须是 JSON 对象')
      }
      const input = parsed as Record<string, unknown>
      const result =
        item.kind === 'promptSkill'
          ? await callJson<Record<string, unknown>>(
              `/api/d/prompt-skills/${encodeURIComponent(item.qualifiedName)}/render`,
              'POST',
              { variables: input }
            )
          : await callJson<Record<string, unknown>>(
              `/api/d/tools/${encodeURIComponent(item.qualifiedName)}/invoke`,
              'POST',
              { args: input }
            )
      setDebugResult(JSON.stringify(result, null, 2))
    })

  const active = plugins.filter((plugin) => plugin.status !== 'DISABLED' && plugin.status !== 'ERROR').length
  const toolItems = tools.filter((item) => item.kind !== 'promptSkill')
  const skillItems = tools.filter((item) => item.kind === 'promptSkill')

  const renderSchemaEditor = (plugin: PluginItem): React.ReactNode => {
    const schemaItem = schemas[plugin.id]
    const schema = schemaItem?.setupSchema ?? schemaItem?.configSchema
    const properties = schema?.properties ?? {}
    const hasProperties = Object.keys(properties).length > 0
    const methods = schemaItem?.auth?.methods ?? plugin.authMethods
    const apiKeyHint = schemaItem?.auth?.apiKey?.description
    return (
      <div className="pc-editor" style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
        {hasProperties ? (
          <div className="pc-section">
            <h3>插件配置</h3>
            <div style={{ display: 'grid', gap: 8 }}>
              {Object.entries(properties).map(([key, prop]) => {
                const secret = isSecretProperty(key, prop)
                const required = schema?.required?.includes(key) === true
                const value = secret ? secretValues[key] ?? '' : configValues[key] ?? ''
                const update = (next: string): void =>
                  secret
                    ? setSecretValues((prev) => ({ ...prev, [key]: next }))
                    : setConfigValues((prev) => ({ ...prev, [key]: next }))
                const label = `${key}${required ? ' *' : ''}`
                return (
                  <label key={key} style={{ display: 'grid', gap: 4, fontSize: 13 }}>
                    <span>
                      {label}
                      {prop.description !== undefined ? <small style={{ opacity: 0.7 }}> · {prop.description}</small> : null}
                    </span>
                    {prop.enum !== undefined ? (
                      <select className="rg-input" value={value} onChange={(event) => update(event.target.value)}>
                        <option value="">请选择</option>
                        {prop.enum.map((option) => (
                          <option key={String(option)} value={String(option)}>
                            {String(option)}
                          </option>
                        ))}
                      </select>
                    ) : prop.type === 'object' || (prop.type === 'array' && prop.items?.type === 'object') ? (
                      <textarea
                        className="rg-input"
                        rows={3}
                        value={value}
                        placeholder="JSON"
                        onChange={(event) => update(event.target.value)}
                      />
                    ) : (
                      <input
                        className="rg-input"
                        type={secret ? 'password' : prop.type === 'integer' || prop.type === 'number' ? 'number' : 'text'}
                        value={value}
                        placeholder={secret ? '仅写入，不回显' : prop.default !== undefined ? String(prop.default) : ''}
                        onChange={(event) => update(event.target.value)}
                      />
                    )}
                  </label>
                )
              })}
            </div>
            <div className="pc-plugin-actions" style={{ marginTop: 8 }}>
              <button type="button" className="pc-btn" disabled={busy !== ''} onClick={() => void submitSetup(plugin.id)}>
                {busy === `setup:${plugin.id}` ? '保存中…' : '保存配置'}
              </button>
            </div>
          </div>
        ) : (
          <div className="pc-empty">该插件无需额外配置。</div>
        )}

        {methods.length > 0 ? (
          <div className="pc-section" style={{ marginTop: 12 }}>
            <h3>授权管理{apiKeyHint !== undefined ? ` · ${apiKeyHint}` : ''}</h3>
            {methods.includes('apiKey') ? (
              <div className="pc-plugin-actions" style={{ flexWrap: 'wrap' }}>
                <input
                  className="rg-input"
                  type="password"
                  style={{ minWidth: 240 }}
                  placeholder="输入 API Key（仅写入，不回显）"
                  value={authApiKey}
                  onChange={(event) => setAuthApiKey(event.target.value)}
                />
                <button type="button" className="pc-btn" disabled={busy !== ''} onClick={() => void authorizeApiKey(plugin.id)}>
                  {busy === `authorize:${plugin.id}` ? '授权中…' : 'API Key 授权'}
                </button>
              </div>
            ) : null}
            {methods.includes('oauth2') || methods.includes('device_code') ? (
              <div style={{ display: 'grid', gap: 8 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
                  <input
                    className="rg-input"
                    placeholder="clientId（可选）"
                    value={oauthClientId}
                    onChange={(event) => setOauthClientId(event.target.value)}
                  />
                  <input
                    className="rg-input"
                    type="password"
                    placeholder="clientSecret（可选）"
                    value={oauthClientSecret}
                    onChange={(event) => setOauthClientSecret(event.target.value)}
                  />
                  <input
                    className="rg-input"
                    placeholder="redirectUri（可选）"
                    value={oauthRedirectUri}
                    onChange={(event) => setOauthRedirectUri(event.target.value)}
                  />
                </div>
                <div className="pc-plugin-actions" style={{ flexWrap: 'wrap' }}>
                  {methods.includes('oauth2') ? (
                    <button type="button" className="pc-btn" disabled={busy !== ''} onClick={() => void startOAuth(plugin.id, 'oauth2')}>
                      开始 OAuth 授权码
                    </button>
                  ) : null}
                  {methods.includes('device_code') ? (
                    <button type="button" className="pc-btn" disabled={busy !== ''} onClick={() => void startOAuth(plugin.id, 'device_code')}>
                      开始设备码授权
                    </button>
                  ) : null}
                  <button type="button" className="pc-btn" disabled={busy !== ''} onClick={() => void refreshAuth(plugin.id)}>
                    刷新 Token
                  </button>
                  <button type="button" className="pc-btn" disabled={busy !== ''} onClick={() => void revokeAuth(plugin.id)}>
                    吊销授权
                  </button>
                </div>
                {oauthResult !== null ? (
                  <div className="pc-section" style={{ fontSize: 12 }}>
                    {typeof oauthResult.url === 'string' ? (
                      <p>
                        授权链接：
                        <a className="pc-link" href={oauthResult.url} target="_blank" rel="noreferrer">
                          打开授权页
                        </a>
                        <button
                          type="button"
                          className="pc-link"
                          style={{ marginLeft: 8, background: 'none', border: 0, cursor: 'pointer' }}
                          onClick={() => void navigator.clipboard?.writeText(String(oauthResult.url)).catch(() => undefined)}
                        >
                          复制链接
                        </button>
                      </p>
                    ) : null}
                    {typeof oauthResult.verificationUri === 'string' ? (
                      <p>
                        设备验证地址：
                        <a className="pc-link" href={oauthResult.verificationUri} target="_blank" rel="noreferrer">
                          {oauthResult.verificationUri}
                        </a>
                        {typeof oauthResult.userCode === 'string' ? ` · 用户码 ${oauthResult.userCode}` : ''}
                      </p>
                    ) : null}
                    <pre className="pc-json" style={{ maxHeight: 160 }}>{JSON.stringify(oauthResult, null, 2)}</pre>
                  </div>
                ) : null}
                {methods.includes('oauth2') && oauthState !== '' ? (
                  <div className="pc-plugin-actions" style={{ flexWrap: 'wrap' }}>
                    <input
                      className="rg-input"
                      style={{ minWidth: 200 }}
                      placeholder="回调 code"
                      value={oauthCode}
                      onChange={(event) => setOauthCode(event.target.value)}
                    />
                    <input
                      className="rg-input"
                      style={{ minWidth: 180 }}
                      placeholder="state"
                      value={oauthState}
                      onChange={(event) => setOauthState(event.target.value)}
                    />
                    <button type="button" className="pc-btn" disabled={busy !== ''} onClick={() => void completeOAuth(plugin.id)}>
                      完成授权码回调
                    </button>
                  </div>
                ) : null}
                {methods.includes('device_code') ? (
                  <div className="pc-plugin-actions">
                    <button type="button" className="pc-btn" disabled={busy !== ''} onClick={() => void pollDeviceCode(plugin.id)}>
                      轮询设备码状态
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
            {methods.includes('apiKey') ? (
              <div className="pc-plugin-actions" style={{ flexWrap: 'wrap', marginTop: 8 }}>
                <input
                  className="rg-input"
                  type="password"
                  style={{ minWidth: 240 }}
                  placeholder="轮换 API Key（仅写入，不回显）"
                  value={rotateApiKey}
                  onChange={(event) => setRotateApiKey(event.target.value)}
                />
                <button type="button" className="pc-btn" disabled={busy !== ''} onClick={() => void rotateKey(plugin.id)}>
                  {busy === `rotate:${plugin.id}` ? '轮换中…' : '轮换 API Key'}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    )
  }

  const renderDebugger = (item: ToolItem): React.ReactNode => {
    if (debugTarget !== item.qualifiedName) return null
    return (
      <div className="pc-section" style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
        <textarea
          className="rg-input"
          rows={3}
          value={debugInput}
          placeholder="参数 JSON，例如 {}"
          onChange={(event) => setDebugInput(event.target.value)}
        />
        <div className="pc-plugin-actions" style={{ marginTop: 6 }}>
          <button type="button" className="pc-btn" disabled={busy !== ''} onClick={() => void runDebug(item)}>
            {busy === `debug:${item.qualifiedName}` ? '执行中…' : item.kind === 'promptSkill' ? '渲染技能' : '调用工具'}
          </button>
          <button type="button" className="pc-btn" onClick={() => setDebugTarget('')}>
            收起
          </button>
        </div>
        {debugError !== '' ? <div className="pc-error">{debugError}</div> : null}
        {debugResult !== '' ? <pre className="pc-json" style={{ maxHeight: 240 }}>{debugResult}</pre> : null}
      </div>
    )
  }

  return (
    <section className="pc-page" aria-label="插件中心">
      <div className="pc-plugin-actions" style={{ marginBottom: 12 }}>
        <button type="button" className="pc-btn" disabled={busy !== ''} onClick={() => void reloadPlugins()}>
          {busy === 'reload' ? '重载中…' : '重载插件'}
        </button>
        <button type="button" className="pc-btn" disabled={busy !== ''} onClick={() => openInstall('install')}>
          + 安装插件
        </button>
        <button type="button" className="pc-btn" disabled={busy !== ''} onClick={() => void load()}>
          刷新
        </button>
      </div>
      {notice !== '' ? <div className="pc-card-sub" style={{ marginBottom: 8 }}>{notice}</div> : null}
      {installOpen ? (
        <div className="pc-section" style={{ marginBottom: 12, padding: 12, border: '1px solid var(--border)', borderRadius: 8 }}>
          <h3>{installMode === 'upgrade' ? `升级插件 ${upgradeId}` : '安装插件'}</h3>
          <div className="pc-plugin-actions" style={{ flexWrap: 'wrap' }}>
            <select
              className="rg-input"
              style={{ width: 140 }}
              value={sourceType}
              onChange={(event) => {
                const next = event.target.value === 'npm' ? 'npm' : event.target.value === 'git' ? 'git' : 'local'
                setSourceType(next)
                setSource(emptySource(next))
              }}
            >
              <option value="local">本地目录</option>
              <option value="npm">NPM</option>
              <option value="git">Git</option>
            </select>
            {sourceType === 'local' ? (
              <input
                className="rg-input"
                style={{ minWidth: 280 }}
                placeholder="插件目录（需在安装白名单内）"
                value={source.path ?? ''}
                onChange={(event) => setSource((prev) => ({ ...prev, path: event.target.value }))}
              />
            ) : null}
            {sourceType === 'npm' ? (
              <>
                <input
                  className="rg-input"
                  placeholder="包名"
                  value={source.package ?? ''}
                  onChange={(event) => setSource((prev) => ({ ...prev, package: event.target.value }))}
                />
                <input
                  className="rg-input"
                  placeholder="精确版本 x.y.z"
                  value={source.version ?? ''}
                  onChange={(event) => setSource((prev) => ({ ...prev, version: event.target.value }))}
                />
              </>
            ) : null}
            {sourceType === 'git' ? (
              <>
                <input
                  className="rg-input"
                  style={{ minWidth: 240 }}
                  placeholder="Git URL"
                  value={source.url ?? ''}
                  onChange={(event) => setSource((prev) => ({ ...prev, url: event.target.value }))}
                />
                <input
                  className="rg-input"
                  placeholder="固定 commit/tag"
                  value={source.ref ?? ''}
                  onChange={(event) => setSource((prev) => ({ ...prev, ref: event.target.value }))}
                />
                <input
                  className="rg-input"
                  placeholder="subdir（可选）"
                  value={source.subdir ?? ''}
                  onChange={(event) => setSource((prev) => ({ ...prev, subdir: event.target.value }))}
                />
              </>
            ) : null}
          </div>
          <div className="pc-plugin-actions" style={{ marginTop: 8 }}>
            <button type="button" className="pc-btn" disabled={busy !== ''} onClick={() => void submitSource()}>
              {busy === 'install' ? '处理中…' : installMode === 'upgrade' ? '确认升级' : '确认安装'}
            </button>
            <button type="button" className="pc-btn" disabled={busy !== ''} onClick={() => setInstallOpen(false)}>
              取消
            </button>
          </div>
        </div>
      ) : null}
      <div className="pc-cards">
        <div className="pc-card">
          <span className="pc-card-label">已安装插件</span>
          <strong className="pc-card-value">{plugins.length}</strong>
          <span className="pc-card-sub">{active} 个可用</span>
        </div>
        <div className="pc-card">
          <span className="pc-card-label">工具 / 技能</span>
          <strong className="pc-card-value">
            {toolItems.length} / {skillItems.length}
          </strong>
          <span className="pc-card-sub">来自已启用插件</span>
        </div>
        <div className="pc-card">
          <span className="pc-card-label">Lock 校验</span>
          <strong className="pc-card-value">{lock.verified ? '一致' : '存在漂移'}</strong>
          <span className="pc-card-sub">{lock.entries?.length ?? 0} 个锁定条目</span>
        </div>
      </div>
      {error !== '' ? <div className="pc-error">操作失败：{error}</div> : null}
      {lock.lockError !== undefined ? <div className="pc-error">Lock 错误：{lock.lockError}</div> : null}
      {loading ? (
        <div className="pc-empty">正在加载插件…</div>
      ) : plugins.length === 0 ? (
        <div className="pc-empty">暂无已安装插件（核心管理与 /v1 模型调用仍可正常使用）。</div>
      ) : (
        <div className="pc-plugin-list">
          {plugins.map((plugin) => (
            <article key={plugin.id} className="pc-plugin" data-plugin-id={plugin.id} data-plugin-status={plugin.status}>
              <div className="pc-plugin-head">
                <div>
                  <h3 className="pc-plugin-name">{plugin.name}</h3>
                  <div className="pc-plugin-meta">
                    <code>{plugin.id}</code> · v{plugin.version} · {plugin.kind}
                  </div>
                </div>
                <span className={`pc-status pc-status-${plugin.status.toLowerCase()}`}>{plugin.status}</span>
              </div>
              {plugin.description !== null && plugin.description !== '' ? <p className="pc-plugin-desc">{plugin.description}</p> : null}
              {plugin.error !== null ? <div className="pc-error">{plugin.error}</div> : null}
              <div className="pc-plugin-stats">
                <span>工具 {plugin.tools}</span>
                <span>技能 {plugin.promptSkills}</span>
                <span>适配器 {plugin.adapters}</span>
                <span>授权方式 {plugin.authMethods.length > 0 ? plugin.authMethods.join(' / ') : '—'}</span>
                {plugin.auth !== null ? <span>授权状态 {String(plugin.auth.authorized ?? false)}</span> : null}
                {(plugin.secretKeys?.length ?? 0) > 0 ? <span>已存密钥 {plugin.secretKeys?.length ?? 0}</span> : null}
              </div>
              <div className="pc-plugin-actions">
                <button type="button" className="pc-btn" disabled={busy === plugin.id} onClick={() => void toggle(plugin)}>
                  {plugin.status === 'DISABLED' ? '启用' : '停用'}
                </button>
                <button type="button" className="pc-btn" disabled={busy !== ''} onClick={() => openEditor(plugin)}>
                  {editorId === plugin.id ? '收起配置/授权' : '配置 / 授权'}
                </button>
                <button
                  type="button"
                  className="pc-btn"
                  disabled={busy !== ''}
                  onClick={() => {
                    setDebugTarget('')
                    setDebugInput('{}')
                    setDebugError('')
                    void load()
                  }}
                >
                  刷新
                </button>
                <button type="button" className="pc-btn" disabled={busy !== ''} onClick={() => openInstall('upgrade', plugin.id)}>
                  升级
                </button>
                <button type="button" className="pc-btn" disabled={busy === `uninstall:${plugin.id}`} onClick={() => void uninstall(plugin.id)}>
                  卸载
                </button>
                <a className="pc-link" href={`/console/plugins/${encodeURIComponent(plugin.id)}`}>
                  查看诊断
                </a>
              </div>
              {editorId === plugin.id ? renderSchemaEditor(plugin) : null}
            </article>
          ))}
        </div>
      )}
      <div className="pc-sections">
        <section className="pc-section">
          <h3>工具目录</h3>
          {toolItems.length === 0 ? (
            <div className="pc-empty">暂无可用工具</div>
          ) : (
            <ul className="pc-tool-list">
              {toolItems.map((item) => (
                <li key={item.qualifiedName} data-tool={item.qualifiedName}>
                  <code>{item.name}</code>
                  <span>{item.description ?? ''}</span>
                  <small>{item.pluginId}</small>
                  <button
                    type="button"
                    className="pc-link"
                    style={{ marginLeft: 8, background: 'none', border: 0, cursor: 'pointer' }}
                    onClick={() => {
                      setDebugTarget(item.qualifiedName)
                      setDebugInput('{}')
                      setDebugResult('')
                      setDebugError('')
                    }}
                  >
                    调用
                  </button>
                  {renderDebugger(item)}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="pc-section">
          <h3>Prompt 技能</h3>
          {skillItems.length === 0 ? (
            <div className="pc-empty">暂无可用 Prompt 技能</div>
          ) : (
            <ul className="pc-tool-list">
              {skillItems.map((item) => (
                <li key={item.qualifiedName} data-skill={item.qualifiedName}>
                  <code>{item.name}</code>
                  <span>{item.description ?? ''}</span>
                  <small>{item.pluginId}</small>
                  <button
                    type="button"
                    className="pc-link"
                    style={{ marginLeft: 8, background: 'none', border: 0, cursor: 'pointer' }}
                    onClick={() => {
                      setDebugTarget(item.qualifiedName)
                      setDebugInput('{}')
                      setDebugResult('')
                      setDebugError('')
                    }}
                  >
                    渲染
                  </button>
                  {renderDebugger(item)}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </section>
  )
}

/** Plugin diagnostics page: artifact/lock check, capabilities and isolated hook stats. */
export function PluginDiagnostics({ pluginId }: { pluginId?: string }) {
  const [data, setData] = useState<Record<string, unknown> | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    if (pluginId === undefined || pluginId === '') {
      setError('缺少插件 ID')
      setLoading(false)
      return
    }
    try {
      setError('')
      const response = await fetch(`/api/d/plugins/${encodeURIComponent(pluginId)}/diagnostics`)
      const body = await readJson<Record<string, unknown>>(response)
      setData(body)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [pluginId])

  useEffect(() => {
    void load()
  }, [load])

  const plugin = (() => {
    const plugins = Array.isArray(data?.plugins) ? (data.plugins as Array<Record<string, unknown>>) : []
    return plugins[0] ?? null
  })()

  return (
    <section className="pc-page pc-diagnostics" aria-label="插件诊断">
      <div className="pc-plugin-actions">
        <a className="pc-link" href="/console/plugins">
          返回插件中心
        </a>
        <button type="button" className="pc-btn" onClick={() => void load()}>
          刷新诊断
        </button>
      </div>
      {loading ? <div className="pc-empty">正在加载诊断…</div> : null}
      {error !== '' ? <div className="pc-error">{error}</div> : null}
      {plugin !== null ? (
        <>
          <div className="pc-cards">
            <div className="pc-card">
              <span className="pc-card-label">插件</span>
              <strong className="pc-card-value">{String(plugin.name ?? plugin.id ?? pluginId)}</strong>
              <span className="pc-card-sub">
                v{String(plugin.version ?? '—')} · {String(plugin.status ?? '—')}
              </span>
            </div>
            <div className="pc-card">
              <span className="pc-card-label">Lock 校验</span>
              <strong className="pc-card-value">
                {(plugin.lock as { verified?: boolean } | undefined)?.verified ? '一致' : '不一致'}
              </strong>
              <span className="pc-card-sub">digest {String(plugin.digest ?? '—').slice(0, 19)}…</span>
            </div>
            <div className="pc-card">
              <span className="pc-card-label">错误</span>
              <strong className="pc-card-value">{plugin.error === null || plugin.error === undefined ? '无' : '有'}</strong>
              <span className="pc-card-sub">{String(plugin.error ?? '运行正常')}</span>
            </div>
          </div>
          <div className="pc-sections">
            <section className="pc-section">
              <h3>能力与 Hook</h3>
              <pre className="pc-json">
                {JSON.stringify(
                  {
                    tools: plugin.tools,
                    promptSkills: plugin.promptSkills,
                    adapters: plugin.adapters,
                    hooks: plugin.hooks,
                    hookStats: plugin.hookStats,
                    diagnostics: plugin.diagnostics
                  },
                  null,
                  2
                )}
              </pre>
            </section>
            <section className="pc-section">
              <h3>实例状态</h3>
              <pre className="pc-json">{JSON.stringify(plugin.instance ?? null, null, 2)}</pre>
            </section>
          </div>
        </>
      ) : null}
    </section>
  )
}
