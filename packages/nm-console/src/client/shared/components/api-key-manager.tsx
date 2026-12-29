import React, { useEffect, useRef, useState } from 'react'
import { useFormContext } from '@pactor-app/ui'

export interface ApiKeyItem {
  id: string
  name: string
  masked: string
  enabled: boolean
}

function normalizeItems(raw: unknown): ApiKeyItem[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item): item is Record<string, unknown> => item !== null && typeof item === 'object')
    .map((item, index) => ({
      id: typeof item.id === 'string' && item.id !== '' ? item.id : `key-${index + 1}`,
      name: typeof item.name === 'string' && item.name !== '' ? item.name : `密钥 ${index + 1}`,
      masked: typeof item.masked === 'string' ? item.masked : '••••••••',
      enabled: item.enabled !== false,
    }))
}

function maskSecret(input: string): string {
  const secret = input.trim()
  if (secret.length <= 8) return '••••••••'
  return `${secret.slice(0, 3)}••••••••${secret.slice(-4)}`
}

function MoveIcon({ direction }: { direction: 'up' | 'down' }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {direction === 'up' ? <path d="m18 15-6-6-6 6" /> : <path d="m6 9 6 6 6-6" />}
    </svg>
  )
}

/**
 * Interactive multi-key credential manager for Pactor Form.
 *
 * Writes ApiKeyItem[] to the form field named by `name` via FormContext.
 * Plaintext keys are masked immediately and never stored in the value.
 */
export function ApiKeyManager({ name = 'keyItems' }: { name?: string }) {
  const form = useFormContext()
  const initialRef = useRef<ApiKeyItem[]>(normalizeItems(form?.values?.[name]))
  const [items, setItems] = useState<ApiKeyItem[]>(initialRef.current)
  const [draftName, setDraftName] = useState('')
  const [draftSecret, setDraftSecret] = useState('')
  const [error, setError] = useState('')
  const seqRef = useRef(items.length)

  useEffect(() => {
    if (!form) return
    form.registerField(name)
    if (form.values[name] === undefined) form.setValue(name, initialRef.current)
    return () => form.unregisterField(name)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name])

  const commit = (next: ApiKeyItem[]): void => {
    setItems(next)
    form?.setValue(name, next)
  }

  const addKey = (): void => {
    const secret = draftSecret.trim()
    if (secret === '') {
      setError('请粘贴要添加的 API Key')
      return
    }
    seqRef.current += 1
    const next: ApiKeyItem[] = [
      ...items,
      {
        id: `key-${Date.now()}-${seqRef.current}`,
        name: draftName.trim() || `密钥 ${items.length + 1}`,
        masked: maskSecret(secret),
        enabled: true,
      },
    ]
    commit(next)
    setDraftName('')
    setDraftSecret('')
    setError('')
  }

  const toggle = (id: string): void => {
    commit(items.map((item) => (item.id === id ? { ...item, enabled: !item.enabled } : item)))
  }

  const rename = (id: string, value: string): void => {
    commit(items.map((item) => (item.id === id ? { ...item, name: value } : item)))
  }

  const remove = (id: string): void => {
    commit(items.filter((item) => item.id !== id))
  }

  const move = (index: number, delta: -1 | 1): void => {
    const target = index + delta
    if (target < 0 || target >= items.length) return
    const next = [...items]
    const current = next[index]!
    const swap = next[target]!
    next[index] = swap
    next[target] = current
    commit(next)
  }

  const firstEnabledId = items.find((item) => item.enabled)?.id
  const enabledCount = items.filter((item) => item.enabled).length

  return (
    <div className="api-key-manager">
      <div className="api-key-manager-head">
        <div className="api-key-manager-title-row">
          <span className="api-key-manager-title">API Keys</span>
          <span className="api-key-manager-count">{enabledCount} 个生效 / 共 {items.length} 个</span>
        </div>
        <p className="api-key-manager-desc">
          密钥加密保存且仅展示掩码；可启用/停用、上下调整优先级（排在前面的先生效）。
        </p>
      </div>

      {items.length === 0 ? (
        <div className="api-key-empty">尚未配置密钥，请在下方添加至少一个可用的 API Key。</div>
      ) : (
        <ul className="api-key-list">
          {items.map((item, index) => {
            const primary = item.enabled && item.id === firstEnabledId
            return (
              <li key={item.id} className={`api-key-row ${item.enabled ? '' : 'is-disabled'}`}>
                <div className="api-key-order">
                  <span className="api-key-order-num">{index + 1}</span>
                  <span className="api-key-order-label">优先级</span>
                </div>
                <div className="api-key-main">
                  <input
                    className="api-key-name-input"
                    value={item.name}
                    aria-label="密钥名称"
                    onChange={(event) => rename(item.id, event.target.value)}
                  />
                  <span className="api-key-masked">{item.masked}</span>
                </div>
                <span className={`api-key-state ${item.enabled ? (primary ? 'is-primary' : 'is-active') : 'is-off'}`}>
                  {item.enabled ? (primary ? '优先使用' : '生效中') : '已停用'}
                </span>
                <div className="api-key-tools">
                  <button
                    type="button"
                    className="api-key-icon-btn"
                    aria-label="上移"
                    title="上移（提高优先级）"
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <MoveIcon direction="up" />
                  </button>
                  <button
                    type="button"
                    className="api-key-icon-btn"
                    aria-label="下移"
                    title="下移（降低优先级）"
                    disabled={index === items.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <MoveIcon direction="down" />
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={item.enabled}
                    aria-label={item.enabled ? `停用密钥 ${item.name}` : `启用密钥 ${item.name}`}
                    className={`api-key-switch ${item.enabled ? 'is-on' : ''}`}
                    onClick={() => toggle(item.id)}
                  >
                    <span className="api-key-switch-thumb" />
                  </button>
                  <button
                    type="button"
                    className="api-key-icon-btn is-danger"
                    aria-label="删除密钥"
                    title="删除密钥"
                    onClick={() => remove(item.id)}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 6h18" />
                      <path d="M8 6V4h8v2" />
                      <path d="M19 6l-1 14H6L5 6" />
                    </svg>
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {enabledCount === 0 ? <p className="api-key-warning">至少启用一个密钥，否则该供应商无法用于调用。</p> : null}

      <div className="api-key-adder">
        <input
          className="api-key-input"
          placeholder="密钥名称（可选，例如主密钥）"
          value={draftName}
          onChange={(event) => setDraftName(event.target.value)}
        />
        <input
          className="api-key-input api-key-secret"
          type="password"
          placeholder="粘贴 API Key，添加后仅保存掩码"
          value={draftSecret}
          onChange={(event) => {
            setDraftSecret(event.target.value)
            if (error !== '') setError('')
          }}
        />
        <button type="button" className="api-key-add-btn" onClick={addKey}>
          + 添加密钥
        </button>
      </div>
      {error !== '' ? <p className="api-key-error">{error}</p> : null}
    </div>
  )
}
