import React, { useCallback, useEffect, useMemo, useState } from 'react'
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

function statusTone(status: string): string {
  const normalized = status.toUpperCase()
  if (normalized === 'LOADED' || normalized === 'READY' || normalized === 'AUTHORIZED') return 'ok'
  if (normalized === 'DISABLED') return 'muted'
  if (normalized === 'ERROR' || normalized === 'FAILED') return 'danger'
  return 'warn'
}

function pluginInitial(name: string): string {
  return name.trim().slice(0, 1).toUpperCase() || 'P'
}

type CenterTab = 'plugins' | 'tools' | 'lock'

/** Plugin center: tabbed lifecycle, configuration, authorization, lock and tool/skill debugging. */
export function PluginCenter() {
  const [plugins, setPlugins] = useState<PluginItem[]>([])
  const [tools, setTools] = useState<ToolItem[]>([])
  const [schemas, setSchemas] = useState<Record<string, SetupSchemaItem>>({})
  const [lock, setLock] = useState<LockData>({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [tab, setTab] = useState<CenterTab>('plugins')

  const [pluginQuery, setPluginQuery] = useState('')
  const [toolQuery, setToolQuery] = useState('')

  const [installOpen, setInstallOpen] = useState(false)
  const [installMode, setInstallMode] = useState<'install' | 'upgrade'>('install')
  const [upgradeId, setUpgradeId] = useState('')
  const [sourceType, setSourceType] = useState<'local' | 'npm' | 'git'>('local')
  const [source, setSource] = useState<InstallSource>(emptySource('local'))
  const [uninstallTarget, setUninstallTarget] = useState<PluginItem | null>(null)

  const [editorId, setEditorId] = useState('')
  const [editorTab, setEditorTab] = useState<'config' | 'auth'>('config')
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

  const [debugTarget, setDebugTarget] = useState('')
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
    return runAction(`toggle:${plugin.id}`, async () => {
      await callJson(`/api/d/plugins/${encodeURIComponent(plugin.id)}/${action}`, 'POST', {})
      setNotice(`插件 ${plugin.name} 已${action === 'enable' ? '启用' : '停用'}`)
      await load()
    })
  }

  const closeEditor = (): void => {
    setEditorId('')
    setOauthResult(null)
    setOauthState('')
    setOauthCode('')
    setAuthApiKey('')
    setRotateApiKey('')
  }

  const openEditor = (plugin: PluginItem, initialTab: 'config' | 'auth' = 'config'): void => {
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
    setEditorTab(initialTab)
    setEditorId(plugin.id)
  }

  const submitSetup = (pluginId: string): Promise<void> =>
    runAction(`setup:${pluginId}`, async () => {
      const schema = schemas[pluginId]?.setupSchema ?? schemas[pluginId]?.configSchema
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

  const uninstall = (plugin: PluginItem): Promise<void> =>
    runAction(`uninstall:${plugin.id}`, async () => {
      await callJson(`/api/d/plugins/${encodeURIComponent(plugin.id)}/uninstall`, 'POST', {})
      if (editorId === plugin.id) closeEditor()
      setUninstallTarget(null)
      setNotice('插件已卸载')
      await load()
    })

  const reloadPlugins = (): Promise<void> =>
    runAction('reload', async () => {
      await callJson('/api/d/plugins/reload', 'POST', {})
      setNotice('插件已重载')
      await load()
    })

  const openDebug = (item: ToolItem): void => {
    setDebugTarget(item.qualifiedName)
    setDebugInput(item.kind === 'promptSkill' ? '{\n  "name": "示例"\n}' : '{}')
    setDebugResult('')
    setDebugError('')
  }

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
  const filteredPlugins = useMemo(() => {
    const keyword = pluginQuery.trim().toLowerCase()
    if (keyword === '') return plugins
    return plugins.filter((plugin) =>
      [plugin.name, plugin.id, plugin.description ?? ''].some((value) => value.toLowerCase().includes(keyword))
    )
  }, [plugins, pluginQuery])
  const filteredTools = useMemo(() => {
    const keyword = toolQuery.trim().toLowerCase()
    const list = [...toolItems, ...skillItems]
    if (keyword === '') return list
    return list.filter((item) =>
      [item.name, item.qualifiedName, item.description ?? '', item.pluginId].some((value) =>
        value.toLowerCase().includes(keyword)
      )
    )
  }, [skillItems, toolItems, toolQuery])
  const editorPlugin = editorId === '' ? null : plugins.find((plugin) => plugin.id === editorId) ?? null
  const debugItem = debugTarget === '' ? null : tools.find((item) => item.qualifiedName === debugTarget) ?? null

  const renderPluginDrawer = (plugin: PluginItem): React.ReactNode => {
    const schemaItem = schemas[plugin.id]
    const schema = schemaItem?.setupSchema ?? schemaItem?.configSchema
    const properties = schema?.properties ?? {}
    const hasProperties = Object.keys(properties).length > 0
    const methods = schemaItem?.auth?.methods ?? plugin.authMethods
    const apiKeyHint = schemaItem?.auth?.apiKey?.description
    const hasAuth = methods.length > 0
    return (
      <div className="pc-drawer-backdrop" role="presentation" onMouseDown={(event) => {
        if (event.target === event.currentTarget && busy === '') closeEditor()
      }}>
        <aside className="pc-drawer" role="dialog" aria-label={`${plugin.name} 配置与授权`}>
          <header className="pc-drawer-head">
            <div className="pc-plugin-identity">
              <span className="pc-plugin-avatar">{pluginInitial(plugin.name)}</span>
              <div>
                <h3 className="pc-plugin-name">{plugin.name}</h3>
                <div className="pc-plugin-meta">
                  <code>{plugin.id}</code> · v{plugin.version} · {plugin.kind}
                </div>
              </div>
            </div>
            <button type="button" className="pc-icon-btn" aria-label="关闭配置抽屉" onClick={closeEditor} disabled={busy !== ''}>
              ✕
            </button>
          </header>

          <div className="pc-drawer-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={editorTab === 'config'}
              className={`pc-subtab ${editorTab === 'config' ? 'is-active' : ''}`}
              onClick={() => setEditorTab('config')}
            >
              配置
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={editorTab === 'auth'}
              className={`pc-subtab ${editorTab === 'auth' ? 'is-active' : ''}`}
              onClick={() => setEditorTab('auth')}
            >
              授权{hasAuth ? ` (${methods.join(' / ')})` : ''}
            </button>
          </div>

          <div className="pc-drawer-body">
            {editorTab === 'config' ? (
              hasProperties ? (
                <div className="pc-form">
                  {Object.entries(properties).map(([key, prop]) => {
                    const secret = isSecretProperty(key, prop)
                    const required = schema?.required?.includes(key) === true
                    const value = secret ? secretValues[key] ?? '' : configValues[key] ?? ''
                    const update = (next: string): void =>
                      secret
                        ? setSecretValues((prev) => ({ ...prev, [key]: next }))
                        : setConfigValues((prev) => ({ ...prev, [key]: next }))
                    return (
                      <label key={key} className="pc-field">
                        <span className="pc-field-label">
                          {key}
                          {required ? <span className="pc-required"> *</span> : null}
                          {prop.description !== undefined ? <small> · {prop.description}</small> : null}
                        </span>
                        {prop.enum !== undefined ? (
                          <select className="pb-input" value={value} onChange={(event) => update(event.target.value)}>
                            <option value="">请选择</option>
                            {prop.enum.map((option) => (
                              <option key={String(option)} value={String(option)}>
                                {String(option)}
                              </option>
                            ))}
                          </select>
                        ) : prop.type === 'object' || (prop.type === 'array' && prop.items?.type === 'object') ? (
                          <textarea
                            className="pb-input pc-textarea"
                            rows={4}
                            value={value}
                            placeholder="JSON"
                            onChange={(event) => update(event.target.value)}
                          />
                        ) : (
                          <input
                            className="pb-input"
                            type={secret ? 'password' : prop.type === 'integer' || prop.type === 'number' ? 'number' : 'text'}
                            value={value}
                            placeholder={secret ? '仅写入，不回显' : prop.default !== undefined ? String(prop.default) : ''}
                            onChange={(event) => update(event.target.value)}
                          />
                        )}
                      </label>
                    )
                  })}
                  <div className="pc-drawer-actions">
                    <button type="button" className="pb-btn is-primary" disabled={busy !== ''} onClick={() => void submitSetup(plugin.id)}>
                      {busy === `setup:${plugin.id}` ? '保存中…' : '保存配置'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="pc-empty">该插件无需额外配置。</div>
              )
            ) : hasAuth ? (
              <div className="pc-form">
                {methods.includes('apiKey') ? (
                  <section className="pc-auth-block">
                    <h4>API Key 授权{apiKeyHint !== undefined ? ` · ${apiKeyHint}` : ''}</h4>
                    <div className="pc-inline-form">
                      <input
                        className="pb-input"
                        type="password"
                        placeholder="输入 API Key（仅写入，不回显）"
                        value={authApiKey}
                        onChange={(event) => setAuthApiKey(event.target.value)}
                      />
                      <button type="button" className="pb-btn" disabled={busy !== ''} onClick={() => void authorizeApiKey(plugin.id)}>
                        {busy === `authorize:${plugin.id}` ? '授权中…' : '授权'}
                      </button>
                    </div>
                    <div className="pc-inline-form">
                      <input
                        className="pb-input"
                        type="password"
                        placeholder="轮换 API Key（仅写入，不回显）"
                        value={rotateApiKey}
                        onChange={(event) => setRotateApiKey(event.target.value)}
                      />
                      <button type="button" className="pb-btn" disabled={busy !== ''} onClick={() => void rotateKey(plugin.id)}>
                        {busy === `rotate:${plugin.id}` ? '轮换中…' : '轮换'}
                      </button>
                    </div>
                  </section>
                ) : null}

                {methods.includes('oauth2') || methods.includes('device_code') ? (
                  <section className="pc-auth-block">
                    <h4>OAuth 授权</h4>
                    <div className="pc-grid-3">
                      <input className="pb-input" placeholder="clientId（可选）" value={oauthClientId} onChange={(event) => setOauthClientId(event.target.value)} />
                      <input className="pb-input" type="password" placeholder="clientSecret（可选）" value={oauthClientSecret} onChange={(event) => setOauthClientSecret(event.target.value)} />
                      <input className="pb-input" placeholder="redirectUri（可选）" value={oauthRedirectUri} onChange={(event) => setOauthRedirectUri(event.target.value)} />
                    </div>
                    <div className="pc-inline-actions">
                      {methods.includes('oauth2') ? (
                        <button type="button" className="pb-btn" disabled={busy !== ''} onClick={() => void startOAuth(plugin.id, 'oauth2')}>
                          开始授权码授权
                        </button>
                      ) : null}
                      {methods.includes('device_code') ? (
                        <button type="button" className="pb-btn" disabled={busy !== ''} onClick={() => void startOAuth(plugin.id, 'device_code')}>
                          开始设备码授权
                        </button>
                      ) : null}
                      <button type="button" className="pb-btn" disabled={busy !== ''} onClick={() => void refreshAuth(plugin.id)}>
                        刷新 Token
                      </button>
                      <button type="button" className="pb-btn" disabled={busy !== ''} onClick={() => void revokeAuth(plugin.id)}>
                        吊销授权
                      </button>
                    </div>
                    {oauthResult !== null ? (
                      <div className="pc-oauth-result">
                        {typeof oauthResult.url === 'string' ? (
                          <p>
                            授权链接：
                            <a className="pc-link" href={oauthResult.url} target="_blank" rel="noreferrer">
                              打开授权页
                            </a>
                            <button
                              type="button"
                              className="pc-link"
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
                        <pre className="pc-json">{JSON.stringify(oauthResult, null, 2)}</pre>
                      </div>
                    ) : null}
                    {methods.includes('oauth2') && oauthState !== '' ? (
                      <div className="pc-inline-actions">
                        <input className="pb-input" placeholder="回调 code" value={oauthCode} onChange={(event) => setOauthCode(event.target.value)} />
                        <input className="pb-input" placeholder="state" value={oauthState} onChange={(event) => setOauthState(event.target.value)} />
                        <button type="button" className="pb-btn is-primary" disabled={busy !== ''} onClick={() => void completeOAuth(plugin.id)}>
                          完成回调
                        </button>
                      </div>
                    ) : null}
                    {methods.includes('device_code') ? (
                      <div className="pc-inline-actions">
                        <button type="button" className="pb-btn" disabled={busy !== ''} onClick={() => void pollDeviceCode(plugin.id)}>
                          轮询设备码状态
                        </button>
                      </div>
                    ) : null}
                  </section>
                ) : null}
              </div>
            ) : (
              <div className="pc-empty">该插件无需授权。</div>
            )}
          </div>
        </aside>
      </div>
    )
  }

  const renderInstallModal = (): React.ReactNode => (
    <div className="pc-modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && busy === '') setInstallOpen(false)
    }}>
      <div className="pc-modal" role="dialog" aria-label={installMode === 'upgrade' ? '升级插件' : '安装插件'}>
        <header className="pc-modal-head">
          <h3>{installMode === 'upgrade' ? `升级插件 ${upgradeId}` : '安装插件'}</h3>
          <button type="button" className="pc-icon-btn" aria-label="关闭安装弹窗" onClick={() => setInstallOpen(false)} disabled={busy !== ''}>
            ✕
          </button>
        </header>
        <div className="pc-modal-body">
          <div className="pc-source-tabs">
            {(['local', 'npm', 'git'] as const).map((type) => (
              <button
                key={type}
                type="button"
                className={`pc-subtab ${sourceType === type ? 'is-active' : ''}`}
                onClick={() => {
                  setSourceType(type)
                  setSource(emptySource(type))
                }}
              >
                {type === 'local' ? '本地目录' : type === 'npm' ? 'NPM 包' : 'Git 仓库'}
              </button>
            ))}
          </div>
          {sourceType === 'local' ? (
            <label className="pc-field">
              <span className="pc-field-label">插件目录（需在安装白名单内）</span>
              <input className="pb-input" placeholder="例如 /path/to/plugin" value={source.path ?? ''} onChange={(event) => setSource((prev) => ({ ...prev, path: event.target.value }))} />
            </label>
          ) : null}
          {sourceType === 'npm' ? (
            <div className="pc-grid-2">
              <label className="pc-field">
                <span className="pc-field-label">包名</span>
                <input className="pb-input" placeholder="包名" value={source.package ?? ''} onChange={(event) => setSource((prev) => ({ ...prev, package: event.target.value }))} />
              </label>
              <label className="pc-field">
                <span className="pc-field-label">精确版本</span>
                <input className="pb-input" placeholder="x.y.z" value={source.version ?? ''} onChange={(event) => setSource((prev) => ({ ...prev, version: event.target.value }))} />
              </label>
            </div>
          ) : null}
          {sourceType === 'git' ? (
            <div className="pc-grid-2">
              <label className="pc-field">
                <span className="pc-field-label">Git URL</span>
                <input className="pb-input" placeholder="https://github.com/org/repo" value={source.url ?? ''} onChange={(event) => setSource((prev) => ({ ...prev, url: event.target.value }))} />
              </label>
              <label className="pc-field">
                <span className="pc-field-label">固定 commit / tag</span>
                <input className="pb-input" placeholder="commit 或 tag" value={source.ref ?? ''} onChange={(event) => setSource((prev) => ({ ...prev, ref: event.target.value }))} />
              </label>
              <label className="pc-field">
                <span className="pc-field-label">subdir（可选）</span>
                <input className="pb-input" placeholder="插件子目录" value={source.subdir ?? ''} onChange={(event) => setSource((prev) => ({ ...prev, subdir: event.target.value }))} />
              </label>
            </div>
          ) : null}
          <p className="pc-hint">安装/升级仅接受受控来源，完成后需要重载插件；第三方插件代码等价于受信进程内代码。</p>
        </div>
        <footer className="pc-modal-actions">
          <button type="button" className="pb-btn" disabled={busy !== ''} onClick={() => setInstallOpen(false)}>取消</button>
          <button type="button" className="pb-btn is-primary" disabled={busy !== ''} onClick={() => void submitSource()}>
            {busy === 'install' ? '处理中…' : installMode === 'upgrade' ? '确认升级' : '确认安装'}
          </button>
        </footer>
      </div>
    </div>
  )

  const renderUninstallConfirm = (): React.ReactNode => {
    if (uninstallTarget === null) return null
    const target = uninstallTarget
    return (
      <div className="pc-modal-backdrop" role="presentation" onMouseDown={(event) => {
        if (event.target === event.currentTarget && busy === '') setUninstallTarget(null)
      }}>
        <div className="pc-modal pc-modal-sm" role="dialog" aria-label="确认卸载插件">
          <header className="pc-modal-head">
            <h3>确认卸载插件</h3>
            <button type="button" className="pc-icon-btn" aria-label="关闭确认弹窗" onClick={() => setUninstallTarget(null)} disabled={busy !== ''}>✕</button>
          </header>
          <div className="pc-modal-body">
            <p>确认卸载 <strong>{target.name}</strong>（<code>{target.id}</code>）？</p>
            <p className="pc-hint">卸载会清理该插件的实例配置与密钥引用，且不可恢复。</p>
          </div>
          <footer className="pc-modal-actions">
            <button type="button" className="pb-btn" disabled={busy !== ''} onClick={() => setUninstallTarget(null)}>取消</button>
            <button
              type="button"
              className="pb-btn pc-btn-danger"
              disabled={busy === `uninstall:${target.id}`}
              onClick={() => void uninstall(target)}
            >
              {busy === `uninstall:${target.id}` ? '卸载中…' : '确认卸载'}
            </button>
          </footer>
        </div>
      </div>
    )
  }

  const renderDebugModal = (): React.ReactNode => {
    if (debugItem === null) return null
    return (
      <div className="pc-modal-backdrop" role="presentation" onMouseDown={(event) => {
        if (event.target === event.currentTarget && busy === '') setDebugTarget('')
      }}>
        <div className="pc-modal" role="dialog" aria-label={`调试 ${debugItem.name}`}>
          <header className="pc-modal-head">
            <div>
              <h3>{debugItem.kind === 'promptSkill' ? `渲染 Prompt 技能 · ${debugItem.name}` : `调用工具 · ${debugItem.name}`}</h3>
              <div className="pc-plugin-meta"><code>{debugItem.qualifiedName}</code> · {debugItem.pluginId}</div>
            </div>
            <button type="button" className="pc-icon-btn" aria-label="关闭调试弹窗" onClick={() => setDebugTarget('')} disabled={busy !== ''}>✕</button>
          </header>
          <div className="pc-modal-body">
            {debugItem.description ? <p className="pc-hint">{debugItem.description}</p> : null}
            <label className="pc-field">
              <span className="pc-field-label">{debugItem.kind === 'promptSkill' ? '变量 JSON（variables）' : '调用参数 JSON（args）'}</span>
              <textarea
                className="pb-input pc-textarea pc-mono"
                rows={6}
                value={debugInput}
                placeholder="{}"
                onChange={(event) => setDebugInput(event.target.value)}
              />
            </label>
            {debugError !== '' ? <div className="pb-state is-error">{debugError}</div> : null}
            {debugResult !== '' ? <pre className="pc-json">{debugResult}</pre> : null}
          </div>
          <footer className="pc-modal-actions">
            <button type="button" className="pb-btn" disabled={busy !== ''} onClick={() => setDebugTarget('')}>关闭</button>
            <button type="button" className="pb-btn is-primary" disabled={busy !== ''} onClick={() => void runDebug(debugItem)}>
              {busy === `debug:${debugItem.qualifiedName}` ? '执行中…' : debugItem.kind === 'promptSkill' ? '渲染' : '调用'}
            </button>
          </footer>
        </div>
      </div>
    )
  }

  return (
    <section className="pc-page" aria-label="插件中心">
      <div className="pc-toolbar">
        <div className="pc-stats" aria-label="插件概览">
          <div className="pc-stat">
            <span className="pc-stat-label">已安装插件</span>
            <strong className="pc-stat-value">{plugins.length}</strong>
            <span className="pc-stat-sub">{active} 个可用</span>
          </div>
          <div className="pc-stat">
            <span className="pc-stat-label">工具 / Prompt 技能</span>
            <strong className="pc-stat-value">{toolItems.length} / {skillItems.length}</strong>
            <span className="pc-stat-sub">来自已启用插件</span>
          </div>
          <div className="pc-stat">
            <span className="pc-stat-label">Lock 校验</span>
            <strong className="pc-stat-value">{lock.verified ? '一致' : '存在漂移'}</strong>
            <span className="pc-stat-sub">{lock.entries?.length ?? 0} 个锁定条目</span>
          </div>
        </div>
        <div className="pc-toolbar-actions">
          <button type="button" className="pb-btn" disabled={busy !== ''} onClick={() => void reloadPlugins()}>
            {busy === 'reload' ? '重载中…' : '重载插件'}
          </button>
          <button type="button" className="pb-btn is-primary" disabled={busy !== ''} onClick={() => openInstall('install')}>
            + 安装插件
          </button>
          <button type="button" className="pb-btn" disabled={busy !== ''} onClick={() => void load()}>
            刷新
          </button>
        </div>
      </div>

      <div className="pc-banner-area">
        {notice !== '' ? <div className="pb-state is-ok" role="status">{notice}</div> : null}
        {error !== '' ? <div className="pb-state is-error" role="alert">操作失败：{error}</div> : null}
        {lock.lockError !== undefined ? <div className="pb-state is-error">Lock 错误：{lock.lockError}</div> : null}
      </div>

      <div className="pc-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'plugins'} className={`pc-tab ${tab === 'plugins' ? 'is-active' : ''}`} onClick={() => setTab('plugins')}>
          已安装插件 <span>{plugins.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'tools'} className={`pc-tab ${tab === 'tools' ? 'is-active' : ''}`} onClick={() => setTab('tools')}>
          工具与 Prompt 技能 <span>{tools.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'lock'} className={`pc-tab ${tab === 'lock' ? 'is-active' : ''}`} onClick={() => setTab('lock')}>
          Lock 与安装 <span>{lock.entries?.length ?? 0}</span>
        </button>
      </div>

      {tab === 'plugins' ? (
        <div className="pc-panel">
          <div className="pc-panel-toolbar">
            <input
              className="pb-input pc-search"
              placeholder="搜索插件名称、ID 或描述"
              value={pluginQuery}
              onChange={(event) => setPluginQuery(event.target.value)}
            />
            <span className="pb-sub">共 {filteredPlugins.length} / {plugins.length} 个</span>
          </div>
          {loading ? (
            <div className="pc-empty">正在加载插件…</div>
          ) : filteredPlugins.length === 0 ? (
            <div className="pc-empty">{plugins.length === 0 ? '暂无已安装插件（核心管理与 /v1 模型调用仍可正常使用）。' : '没有匹配的插件。'}</div>
          ) : (
            <div className="pc-plugin-grid">
              {filteredPlugins.map((plugin) => {
                const schemaItem = schemas[plugin.id]
                const methods = schemaItem?.auth?.methods ?? plugin.authMethods
                const authorized = plugin.auth !== null && plugin.auth.authorized === true
                return (
                  <article key={plugin.id} className="pc-plugin-card" data-plugin-id={plugin.id} data-plugin-status={plugin.status}>
                    <div className="pc-plugin-head">
                      <div className="pc-plugin-identity">
                        <span className="pc-plugin-avatar">{pluginInitial(plugin.name)}</span>
                        <div>
                          <h3 className="pc-plugin-name">{plugin.name}</h3>
                          <div className="pc-plugin-meta">
                            <code>{plugin.id}</code> · v{plugin.version} · {plugin.kind}
                          </div>
                        </div>
                      </div>
                      <span className={`pc-status pc-tone-${statusTone(plugin.status)}`}>{plugin.status}</span>
                    </div>
                    {plugin.description !== null && plugin.description !== '' ? <p className="pc-plugin-desc">{plugin.description}</p> : null}
                    {plugin.error !== null ? <div className="pb-state is-error">{plugin.error}</div> : null}
                    <div className="pc-chip-row">
                      <span className="pc-chip">工具 {plugin.tools}</span>
                      <span className="pc-chip">技能 {plugin.promptSkills}</span>
                      <span className="pc-chip">适配器 {plugin.adapters}</span>
                      {methods.length > 0 ? (
                        <span className={`pc-chip ${authorized ? 'is-ok' : ''}`}>
                          授权 {methods.join('/')} · {authorized ? '已授权' : '未授权'}
                        </span>
                      ) : null}
                      {(plugin.secretKeys?.length ?? 0) > 0 ? <span className="pc-chip">已存密钥 {plugin.secretKeys?.length}</span> : null}
                    </div>
                    <div className="pc-plugin-actions">
                      <button type="button" className="pb-btn is-primary" disabled={busy !== ''} onClick={() => openEditor(plugin, 'config')}>
                        配置
                      </button>
                      {methods.length > 0 ? (
                        <button type="button" className="pb-btn" disabled={busy !== ''} onClick={() => openEditor(plugin, 'auth')}>
                          {authorized ? '授权管理' : '去授权'}
                        </button>
                      ) : null}
                      <button type="button" className="pb-btn" disabled={busy === `toggle:${plugin.id}`} onClick={() => void toggle(plugin)}>
                        {busy === `toggle:${plugin.id}` ? '处理中…' : plugin.status === 'DISABLED' ? '启用' : '停用'}
                      </button>
                      <a className="pb-link" href={`/console/plugins/${encodeURIComponent(plugin.id)}`}>
                        诊断
                      </a>
                      <span className="pc-spacer" />
                      <button type="button" className="pb-link" disabled={busy !== ''} onClick={() => openInstall('upgrade', plugin.id)}>
                        升级
                      </button>
                      <button
                        type="button"
                        className="pb-link is-danger"
                        disabled={busy === `uninstall:${plugin.id}`}
                        onClick={() => setUninstallTarget(plugin)}
                      >
                        卸载
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </div>
      ) : null}

      {tab === 'tools' ? (
        <div className="pc-panel">
          <div className="pc-panel-toolbar">
            <input
              className="pb-input pc-search"
              placeholder="搜索工具、Prompt 技能或所属插件"
              value={toolQuery}
              onChange={(event) => setToolQuery(event.target.value)}
            />
            <span className="pb-sub">共 {filteredTools.length} / {tools.length} 项</span>
          </div>
          {filteredTools.length === 0 ? (
            <div className="pc-empty">{tools.length === 0 ? '暂无可用工具或 Prompt 技能。' : '没有匹配的工具或技能。'}</div>
          ) : (
            <div className="pc-tool-grid">
              {filteredTools.map((item) => (
                <article
                  key={item.qualifiedName}
                  className="pc-tool-card"
                  data-tool={item.kind === 'promptSkill' ? undefined : item.qualifiedName}
                  data-skill={item.kind === 'promptSkill' ? item.qualifiedName : undefined}
                >
                  <div className="pc-tool-head">
                    <div style={{ minWidth: 0 }}>
                      <h4>{item.name}</h4>
                      <div className="pc-plugin-meta"><code>{item.qualifiedName}</code></div>
                    </div>
                    <span className={`pc-status pc-tone-${item.kind === 'promptSkill' ? 'warn' : 'ok'}`}>
                      {item.kind === 'promptSkill' ? 'Prompt 技能' : '工具'}
                    </span>
                  </div>
                  {item.description ? <p className="pc-plugin-desc">{item.description}</p> : null}
                  <div className="pc-plugin-actions">
                    <span className="pc-chip">来源插件 {item.pluginName ?? item.pluginId}</span>
                    <span className="pc-spacer" />
                    <button type="button" className="pb-btn" onClick={() => openDebug(item)}>
                      {item.kind === 'promptSkill' ? '渲染技能' : '调用工具'}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {tab === 'lock' ? (
        <div className="pc-panel">
          <div className="pc-section-head">
            <div>
              <h3>插件 Lock 校验</h3>
              <p className="pb-sub">插件目录内容必须与 plugins/plugins.lock.yaml 摘要一致，漂移或未锁定插件会被标记。</p>
            </div>
            <div className="pc-inline-actions">
              <button type="button" className="pb-btn" disabled={busy !== ''} onClick={() => void reloadPlugins()}>
                重载插件
              </button>
              <button type="button" className="pb-btn" onClick={() => void load()}>重新校验</button>
            </div>
          </div>
          {(lock.drift?.length ?? 0) > 0 ? (
            <div className="pb-state is-error">
              漂移条目：{lock.drift?.map((item) => `${item.id}(${item.status})`).join('、')}
            </div>
          ) : null}
          {lock.entries && lock.entries.length > 0 ? (
            <table className="pb-table">
              <thead>
                <tr>
                  <th>插件 ID</th>
                  <th>状态</th>
                  <th>锁定版本</th>
                  <th>实际版本</th>
                </tr>
              </thead>
              <tbody>
                {lock.entries.map((entry) => (
                  <tr key={entry.id}>
                    <td><code>{entry.id}</code></td>
                    <td>
                      <span className={`pc-status pc-tone-${entry.status === 'MATCH' || entry.status === 'OK' ? 'ok' : 'danger'}`}>
                        {entry.status}
                      </span>
                    </td>
                    <td>{entry.lockedVersion ?? '—'}</td>
                    <td>{entry.actualVersion ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="pc-empty">暂无 Lock 条目（插件目录可能不可用）。</div>
          )}
          <div className="pc-section-head" style={{ marginTop: 16 }}>
            <div>
              <h3>安装 / 升级插件</h3>
              <p className="pb-sub">支持本地目录（需白名单）、NPM 精确版本、Git 固定 commit/tag；安装后需重载插件。</p>
            </div>
            <button type="button" className="pb-btn is-primary" onClick={() => openInstall('install')}>+ 安装插件</button>
          </div>
          <div className="pc-notes">
            <div className="pc-note">· 插件是受信进程内代码，安装前请完成代码审查。</div>
            <div className="pc-note">· 卸载会清理该插件实例配置与密钥引用，且不可恢复。</div>
            <div className="pc-note">· 新增或修改文件后需执行 pnpm plugins:lock 并重载，否则会报 lock 漂移。</div>
          </div>
        </div>
      ) : null}

      {installOpen ? renderInstallModal() : null}
      {editorPlugin !== null ? renderPluginDrawer(editorPlugin) : null}
      {renderUninstallConfirm()}
      {renderDebugModal()}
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
      <div className="pc-toolbar">
        <div className="pc-inline-actions">
          <a className="pb-link" href="/console/plugins">← 返回插件中心</a>
        </div>
        <div className="pc-toolbar-actions">
          <button type="button" className="pb-btn" onClick={() => void load()}>刷新诊断</button>
        </div>
      </div>
      {loading ? <div className="pc-empty">正在加载诊断…</div> : null}
      {error !== '' ? <div className="pb-state is-error">{error}</div> : null}
      {plugin !== null ? (
        <>
          <div className="pc-stats">
            <div className="pc-stat">
              <span className="pc-stat-label">插件</span>
              <strong className="pc-stat-value">{String(plugin.name ?? plugin.id ?? pluginId)}</strong>
              <span className="pc-stat-sub">v{String(plugin.version ?? '—')} · {String(plugin.status ?? '—')}</span>
            </div>
            <div className="pc-stat">
              <span className="pc-stat-label">Lock 校验</span>
              <strong className="pc-stat-value">{(plugin.lock as { verified?: boolean } | undefined)?.verified ? '一致' : '不一致'}</strong>
              <span className="pc-stat-sub">digest {String(plugin.digest ?? '—').slice(0, 19)}…</span>
            </div>
            <div className="pc-stat">
              <span className="pc-stat-label">错误</span>
              <strong className="pc-stat-value">{plugin.error === null || plugin.error === undefined ? '无' : '有'}</strong>
              <span className="pc-stat-sub">{String(plugin.error ?? '运行正常')}</span>
            </div>
          </div>
          <div className="pc-diagnostics-grid">
            <section className="pc-panel">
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
            <section className="pc-panel">
              <h3>实例状态</h3>
              <pre className="pc-json">{JSON.stringify(plugin.instance ?? null, null, 2)}</pre>
            </section>
          </div>
        </>
      ) : null}
    </section>
  )
}
