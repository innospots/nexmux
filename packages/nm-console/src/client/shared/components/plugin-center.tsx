import React, { useCallback, useEffect, useState } from 'react'
import { csrfFetch } from '../http.js'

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
  auth: Record<string, unknown> | null
}

interface ToolItem {
  name: string
  qualifiedName: string
  kind: 'tool' | 'promptSkill' | string
  description?: string
  pluginId: string
  pluginName?: string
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

async function readJson<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as Envelope<T> & T
  if (!response.ok) throw new Error(body.message || `HTTP ${response.status}`)
  return body && typeof body === 'object' && body.success === true && 'data' in body ? (body.data as T) : (body as T)
}

/** Plugin center: installed plugin list, lock drift summary, enable/disable and tool/skill directory. */
export function PluginCenter() {
  const [plugins, setPlugins] = useState<PluginItem[]>([])
  const [tools, setTools] = useState<ToolItem[]>([])
  const [lock, setLock] = useState<LockData>({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      setError('')
      const [pluginResponse, toolResponse, lockResponse] = await Promise.all([
        fetch('/api/d/plugins'),
        fetch('/api/d/tools'),
        fetch('/api/d/plugins/lock')
      ])
      const pluginBody = await readJson<{ items: PluginItem[] }>(pluginResponse)
      const toolBody = await readJson<{ items: ToolItem[] }>(toolResponse)
      const lockBody = await readJson<LockData>(lockResponse)
      setPlugins(pluginBody.items ?? [])
      setTools(toolBody.items ?? [])
      setLock(lockBody)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const toggle = async (plugin: PluginItem): Promise<void> => {
    const action = plugin.status === 'DISABLED' ? 'enable' : 'disable'
    setBusy(plugin.id)
    try {
      setError('')
      const response = await csrfFetch(`/api/d/plugins/${encodeURIComponent(plugin.id)}/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}'
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as Envelope<unknown>
        throw new Error(body.message || `HTTP ${response.status}`)
      }
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const active = plugins.filter((plugin) => plugin.status !== 'DISABLED' && plugin.status !== 'ERROR').length
  const toolItems = tools.filter((item) => item.kind !== 'promptSkill')
  const skillItems = tools.filter((item) => item.kind === 'promptSkill')

  return (
    <section className="pc-page" aria-label="插件中心">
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
              </div>
              <div className="pc-plugin-actions">
                <button type="button" className="pc-btn" disabled={busy === plugin.id} onClick={() => void toggle(plugin)}>
                  {plugin.status === 'DISABLED' ? '启用' : '停用'}
                </button>
                <button type="button" className="pc-btn" disabled={busy === plugin.id} onClick={() => void load()}>
                  刷新
                </button>
                <a className="pc-link" href={`/console/plugins/${encodeURIComponent(plugin.id)}`}>
                  查看诊断
                </a>
              </div>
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
