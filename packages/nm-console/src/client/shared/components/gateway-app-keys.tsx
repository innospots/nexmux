import React, { useCallback, useEffect, useRef, useState } from 'react'
import { csrfFetch } from '../http.js'

interface Envelope<T> {
  success?: boolean
  data?: T
  message?: string
}

interface ClientAppKey {
  id: string
  name: string
  status: 'active' | 'disabled'
  statusLabel: string
  version: number
  createdAt: string
  lastRotatedAt: string
  isDefault?: boolean
}

interface ClientDetailResponse {
  id: string
  code: string
  appKeys?: ClientAppKey[]
}

interface CreateAppKeyResponse {
  client: ClientDetailResponse
  appKey: ClientAppKey
  appKeyPlaintext: string
}

interface RotateAppKeyResponse {
  clientId: string
  keyId: string
  appKeyPlaintext: string
  appKeyVersion: number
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

function EyeIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.6" />
    </svg>
  )
}

/** AppKey allocation panel: multiple keys per gateway with per-key secret rotation. */
export function GatewayAppKeys({ code }: { code?: string }) {
  const [keys, setKeys] = useState<ClientAppKey[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState('')
  const [copied, setCopied] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [rotateTarget, setRotateTarget] = useState<ClientAppKey | null>(null)
  const [revokeTarget, setRevokeTarget] = useState<ClientAppKey | null>(null)
  const [secret, setSecret] = useState<{ mode: 'created' | 'rotated'; keyId: string; name: string; plaintext: string } | null>(null)
  const [modalError, setModalError] = useState('')
  const nameInputRef = useRef<HTMLInputElement>(null)
  const copiedTimer = useRef<number | null>(null)

  const load = useCallback(async (): Promise<void> => {
    if (!code) return
    try {
      const detail = await requestJson<ClientDetailResponse>(`/api/d/clients/${encodeURIComponent(code)}`)
      setKeys(Array.isArray(detail.appKeys) ? detail.appKeys : [])
      setLoadError('')
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [code])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    return () => {
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current)
    }
  }, [])

  useEffect(() => {
    if (!createOpen) return
    const timer = window.setTimeout(() => nameInputRef.current?.focus(), 40)
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && busy === '') {
        setCreateOpen(false)
        setModalError('')
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('keydown', handleKey)
    }
  }, [createOpen, busy])

  const markCopied = (id: string): void => {
    setCopied(id)
    if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopied(''), 1600)
  }

  const copyValue = (id: string, value: string): void => {
    void copyText(value).then(() => markCopied(id))
  }

  const submitCreate = (): void => {
    if (!code || busy !== '') return
    setBusy('create')
    setModalError('')
    void requestJson<CreateAppKeyResponse>(`/api/d/clients/${encodeURIComponent(code)}/app-keys`, {
      method: 'POST',
      body: JSON.stringify({ name: newName.trim() })
    })
      .then((result) => {
        setKeys(Array.isArray(result.client.appKeys) ? result.client.appKeys : [])
        setCreateOpen(false)
        setNewName('')
        setSecret({
          mode: 'created',
          keyId: result.appKey.id,
          name: result.appKey.name,
          plaintext: result.appKeyPlaintext
        })
      })
      .catch((e) => {
        setModalError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => setBusy(''))
  }

  const submitRevoke = (): void => {
    if (!code || revokeTarget === null || busy !== '') return
    const target = revokeTarget
    setBusy('revoke')
    setModalError('')
    void requestJson<{ keyId: string }>(
      `/api/d/clients/${encodeURIComponent(code)}/app-keys/${encodeURIComponent(target.id)}/revoke`,
      { method: 'POST', body: '{}' }
    )
      .then(async () => {
        setRevokeTarget(null)
        await load()
      })
      .catch((e) => {
        setModalError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => setBusy(''))
  }

  const submitRotate = (): void => {
    if (!code || rotateTarget === null || busy !== '') return
    const target = rotateTarget
    setBusy('rotate')
    setModalError('')
    void requestJson<RotateAppKeyResponse>(
      `/api/d/clients/${encodeURIComponent(code)}/app-keys/${encodeURIComponent(target.id)}/rotate`,
      { method: 'POST', body: '{}' }
    )
      .then(async (result) => {
        setRotateTarget(null)
        await load()
        setSecret({
          mode: 'rotated',
          keyId: target.id,
          name: target.name,
          plaintext: result.appKeyPlaintext
        })
      })
      .catch((e) => {
        setModalError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => setBusy(''))
  }

  return (
    <div className="gw-appkeys">
      <div className="gw-section-head">
        <div>
          <h3 className="gw-section-title">
            AppKey 分配
            <span className="gw-section-count">{keys.length}</span>
          </h3>
          <p className="gw-section-desc">一个网关可分配多个 AppKey，每个 Key 独立管理并单独轮换 Secret。</p>
        </div>
        <button
          type="button"
          className="rg-btn rg-btn-primary gw-add-key-btn"
          disabled={busy !== '' || loading}
          onClick={() => {
            setModalError('')
            setNewName('')
            setCreateOpen(true)
          }}
        >
          + 新建 AppKey
        </button>
      </div>

      {loading ? <div className="gw-empty">加载 AppKey…</div> : null}
      {!loading && loadError !== '' ? <div className="rg-banner is-error">{loadError}</div> : null}
      {!loading && loadError === '' && keys.length === 0 ? (
        <div className="gw-empty">尚未分配 AppKey，点击右上角「新建 AppKey」进行分配。</div>
      ) : null}
      {!loading && loadError === '' && keys.length > 0 ? (
        <div className="gw-appkey-list">
          {keys.map((key) => (
            <div key={key.id} className="gw-appkey-row">
              <div className="gw-appkey-main">
                <div className="gw-appkey-title-line">
                  <span className="gw-appkey-name">{key.name}</span>
                  {key.isDefault ? <span className="gw-appkey-tag is-default">默认</span> : null}
                  <span className={`gw-appkey-tag ${key.status === 'active' ? 'is-active' : 'is-off'}`}>
                    {key.status === 'active' ? '有效' : '已停用'}
                  </span>
                </div>
                <div className="gw-appkey-id-line">
                  <code className="gw-appkey-id">{key.id}</code>
                  <button type="button" className="gw-text-btn" onClick={() => copyValue(key.id, key.id)}>
                    {copied === key.id ? '已复制' : '复制 ID'}
                  </button>
                </div>
                <div className="gw-appkey-meta">
                  <span>上次轮换 · {key.lastRotatedAt}</span>
                  <span>版本 v{key.version}</span>
                </div>
              </div>
              <div className="gw-appkey-actions">
                <button
                  type="button"
                  className="rg-btn gw-btn-sm"
                  disabled={busy !== ''}
                  onClick={() => {
                    setModalError('')
                    setRotateTarget(key)
                  }}
                >
                  轮换 Secret
                </button>
                {key.status === 'active' ? (
                  <button
                    type="button"
                    className="rg-btn gw-btn-sm gw-danger-btn"
                    disabled={busy !== ''}
                    onClick={() => {
                      setModalError('')
                      setRevokeTarget(key)
                    }}
                  >
                    吊销
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {createOpen ? (
        <div
          className="gw-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && busy === '') {
              setCreateOpen(false)
              setModalError('')
            }
          }}
        >
          <div className="gw-modal" role="dialog" aria-modal="true" aria-labelledby="gw-create-key-title">
            <div className="gw-modal-head">
              <div>
                <h4 id="gw-create-key-title">新建 AppKey</h4>
                <p>为当前网关分配一个新的 AppKey，创建后 Secret 仅展示一次。</p>
              </div>
              <button
                type="button"
                className="gw-modal-close"
                aria-label="关闭"
                disabled={busy !== ''}
                onClick={() => {
                  setCreateOpen(false)
                  setModalError('')
                }}
              >
                ×
              </button>
            </div>
            <div className="gw-modal-body">
              <label className="gw-field-label" htmlFor="gw-new-key-name">AppKey 名称</label>
              <input
                id="gw-new-key-name"
                ref={nameInputRef}
                className="rg-input"
                value={newName}
                placeholder="例如：移动端主密钥（可选）"
                disabled={busy !== ''}
                onChange={(event) => setNewName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    submitCreate()
                  }
                }}
              />
              {modalError !== '' ? <div className="rg-banner is-error">{modalError}</div> : null}
            </div>
            <div className="gw-modal-foot">
              <button type="button" className="rg-btn" disabled={busy !== ''} onClick={() => setCreateOpen(false)}>
                取消
              </button>
              <button type="button" className="rg-btn rg-btn-primary" disabled={busy !== ''} onClick={submitCreate}>
                {busy === 'create' ? '创建中…' : '创建 AppKey'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {rotateTarget !== null ? (
        <div
          className="gw-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && busy === '') {
              setRotateTarget(null)
              setModalError('')
            }
          }}
        >
          <div className="gw-modal gw-modal-sm" role="dialog" aria-modal="true" aria-labelledby="gw-rotate-key-title">
            <div className="gw-modal-head">
              <div>
                <h4 id="gw-rotate-key-title">轮换 AppKey Secret</h4>
                <p>仅轮换该 AppKey 的 Secret，不影响网关下的其他 Key。</p>
              </div>
              <button
                type="button"
                className="gw-modal-close"
                aria-label="关闭"
                disabled={busy !== ''}
                onClick={() => {
                  setRotateTarget(null)
                  setModalError('')
                }}
              >
                ×
              </button>
            </div>
            <div className="gw-modal-body">
              <div className="gw-rotate-target">
                <span className="gw-appkey-name">{rotateTarget.name}</span>
                <code className="gw-appkey-id">{rotateTarget.id}</code>
              </div>
              <p className="gw-modal-warning">⚠ 轮换后旧 Secret 立即失效，新 Secret 仅展示一次，请妥善保存。</p>
              {modalError !== '' ? <div className="rg-banner is-error">{modalError}</div> : null}
            </div>
            <div className="gw-modal-foot">
              <button type="button" className="rg-btn" disabled={busy !== ''} onClick={() => setRotateTarget(null)}>
                取消
              </button>
              <button type="button" className="rg-btn rg-btn-primary gw-danger-btn" disabled={busy !== ''} onClick={submitRotate}>
                {busy === 'rotate' ? '轮换中…' : '确认轮换'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {revokeTarget !== null ? (
        <div
          className="gw-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && busy === '') {
              setRevokeTarget(null)
              setModalError('')
            }
          }}
        >
          <div className="gw-modal gw-modal-sm" role="dialog" aria-modal="true" aria-labelledby="gw-revoke-key-title">
            <div className="gw-modal-head">
              <div>
                <h4 id="gw-revoke-key-title">吊销 AppKey</h4>
                <p>吊销后该 AppKey 立即失效，且不可恢复。</p>
              </div>
              <button
                type="button"
                className="gw-modal-close"
                aria-label="关闭"
                disabled={busy !== ''}
                onClick={() => {
                  setRevokeTarget(null)
                  setModalError('')
                }}
              >
                ×
              </button>
            </div>
            <div className="gw-modal-body">
              <div className="gw-rotate-target">
                <span className="gw-appkey-name">{revokeTarget.name}</span>
                <code className="gw-appkey-id">{revokeTarget.id}</code>
              </div>
              {modalError !== '' ? <div className="rg-banner is-error">{modalError}</div> : null}
            </div>
            <div className="gw-modal-foot">
              <button type="button" className="rg-btn" disabled={busy !== ''} onClick={() => setRevokeTarget(null)}>
                取消
              </button>
              <button type="button" className="rg-btn rg-btn-primary gw-danger-btn" disabled={busy !== ''} onClick={submitRevoke}>
                {busy === 'revoke' ? '吊销中…' : '确认吊销'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {secret !== null ? (
        <div
          className="gw-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSecret(null)
          }}
        >
          <div className="gw-modal" role="dialog" aria-modal="true" aria-labelledby="gw-secret-title">
            <div className="gw-modal-head">
              <div>
                <h4 id="gw-secret-title">
                  {secret.mode === 'created' ? 'AppKey 已创建 — 保存 Secret' : '新 AppKey Secret（仅展示一次）'}
                </h4>
                <p>{secret.name} · {secret.keyId}</p>
              </div>
              <button type="button" className="gw-modal-close" aria-label="关闭" onClick={() => setSecret(null)}>
                ×
              </button>
            </div>
            <div className="gw-modal-body">
              <p className="gw-modal-warning">
                {secret.mode === 'created'
                  ? 'AppKey Secret 仅此一次展示，请立即复制并妥善保存。'
                  : '旧 Secret 已失效，请立即复制保存新的 Secret。'}
              </p>
              <div className="gw-secret-box">
                <code>{secret.plaintext}</code>
                <button type="button" className="gw-text-btn" onClick={() => copyValue('secret', secret.plaintext)}>
                  {copied === 'secret' ? '已复制' : '复制'}
                </button>
              </div>
            </div>
            <div className="gw-modal-foot">
              <button type="button" className="rg-btn rg-btn-primary" onClick={() => setSecret(null)}>
                我已保存
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

// Keep reference for icon pool parity when this panel later exposes reveal controls.
void EyeIcon
