import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Dialog, useOptionalRenderer } from '@pactor-app/ui'
import { csrfFetch } from '../http.js'

interface TemplateItem {
  id: string
  code: string
  name: string
  description?: string
  routeCount?: number
  quotaSummary?: string
  rateLimitSummary?: string
  sourceClientCode?: string
}

interface Envelope<T> {
  success?: boolean
  data?: T
  message?: string
}

function templateMeta(item: TemplateItem): string {
  const parts: string[] = []
  parts.push(`${item.routeCount ?? 0} 条路由`)
  if (item.quotaSummary) parts.push(`配额 ${item.quotaSummary}`)
  if (item.rateLimitSummary) parts.push(`限流 ${item.rateLimitSummary}`)
  return parts.join(' · ')
}

function PlusIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function ChevronDownIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

/** Gateway list header split button: main click creates a blank gateway; caret opens saved templates. */
export function GatewayTemplateMenu() {
  const renderer = useOptionalRenderer()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<TemplateItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [pendingDelete, setPendingDelete] = useState<TemplateItem | null>(null)
  const [deleting, setDeleting] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const response = await csrfFetch('/api/d/client-templates?pageSize=100', {
        credentials: 'include',
        headers: { accept: 'application/json' }
      })
      const payload = (await response.json().catch(() => ({}))) as Envelope<{
        items?: TemplateItem[]
      }> & { items?: TemplateItem[] }
      if (!response.ok) throw new Error(payload.message ?? '加载模板失败')
      const data = payload.data ?? payload
      const all = Array.isArray(data.items) ? data.items : []
      setItems(all.filter((item) => typeof item.sourceClientCode === 'string' && item.sourceClientCode !== ''))
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载模板失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!open) return
    const handleClick = (event: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleClick)
      document.removeEventListener('keydown', handleKey)
    }
  }, [open])

  const navigate = (href: string): void => {
    const to = href.startsWith('/console') ? href : `/console${href}`
    if (renderer) {
      void renderer.engine.execute({ action: 'navigate', params: { to } })
      return
    }
    window.location.assign(to)
  }

  const applyTemplate = (item: TemplateItem): void => {
    setOpen(false)
    navigate(`/gateways/new?template=${encodeURIComponent(item.code)}`)
  }

  const confirmDelete = async (): Promise<void> => {
    if (!pendingDelete) return
    setDeleting(true)
    try {
      const response = await csrfFetch(`/api/d/client-templates/${encodeURIComponent(pendingDelete.id)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: { accept: 'application/json' }
      })
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as Envelope<unknown>
        throw new Error(payload.message ?? '删除模板失败')
      }
      setItems((prev) => prev.filter((item) => item.id !== pendingDelete.id))
      setPendingDelete(null)
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除模板失败')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="rl-split gw-template-menu" ref={rootRef}>
      <button
        type="button"
        className="rl-btn rl-btn-primary rl-btn-main"
        onClick={() => navigate('/gateways/new')}
      >
        <PlusIcon />
        <span>新建网关</span>
      </button>
      <button
        type="button"
        className="rl-btn rl-btn-primary rl-btn-caret"
        aria-label="从模板创建网关"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <ChevronDownIcon />
      </button>
      {open ? (
        <div className="gw-template-panel" role="menu">
          <div className="gw-template-panel-head">从模板创建 · 已保存的模板</div>
          {loading ? <div className="gw-template-empty">加载中…</div> : null}
          {!loading && error ? <div className="gw-template-empty is-error">{error}</div> : null}
          {!loading && !error && items.length === 0 ? (
            <div className="gw-template-empty">暂无已保存的模板，可在网关详情中「另存为模板」。</div>
          ) : null}
          <div className="gw-template-list">
            {items.map((item) => (
              <div key={item.id} className="gw-template-item">
                <button
                  type="button"
                  className="gw-template-main"
                  onClick={() => applyTemplate(item)}
                >
                  <span className="gw-template-name">{item.name}</span>
                  <span className="gw-template-meta">{templateMeta(item)}</span>
                </button>
                <Button
                  variant="text"
                  size="small"
                  className="gw-template-delete"
                  icon="trash-2"
                  tooltip="删除模板"
                  onClick={() => setPendingDelete(item)}
                />
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <Dialog
        open={pendingDelete !== null}
        title="删除模板"
        onClose={() => {
          if (!deleting) setPendingDelete(null)
        }}
      >
        <div className="gw-template-confirm">
          <p>
            删除后，模板「{pendingDelete?.name}」将从模板列表中移除，且不可恢复。
          </p>
          <div className="gw-template-confirm-actions">
            <Button text="取消" disabled={deleting} onClick={() => setPendingDelete(null)} />
            <Button
              text="确认删除"
              variant="primary"
              danger
              loading={deleting}
              onClick={() => void confirmDelete()}
            />
          </div>
        </div>
      </Dialog>
    </div>
  )
}
