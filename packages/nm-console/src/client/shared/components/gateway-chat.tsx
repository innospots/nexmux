import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Avatar, Button, ChatInput, Icon, Select } from '@pactor-app/ui'
import {
  streamClientCall,
  type DebugStreamError,
  type DebugStreamMeta
} from '../../debug/debug-data.js'
import { csrfFetch } from '../http.js'

interface AuthRoute {
  code: string
  name: string
  alias?: string
}

interface ClientAppKey {
  id: string
  name: string
  status?: string
}

interface ClientDetail {
  code: string
  name: string
  appKeyId?: string
  appKeys?: ClientAppKey[]
  authRoutes?: AuthRoute[]
}

interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'error'
  content: string
  streaming?: boolean
  meta?: string
}

interface Conversation {
  id: string
  title: string
  createdAt: number
  messages: ChatMessage[]
}

const SUGGESTIONS = [
  '你好，测试一下网关连接',
  '介绍一下你自己',
  '帮我写一段示例代码'
]

function ErrorIcon() {
  return <Icon name="circle-alert" size="sm" className="gw-chat-error-icon" />
}

/** Professional gateway chat workspace built from Pactor UI primitives. */
export function GatewayChat({ code }: { code?: string }) {
  const [detail, setDetail] = useState<ClientDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [routeCode, setRouteCode] = useState('')
  const [appKeyId, setAppKeyId] = useState('')
  const [conversations, setConversations] = useState<Conversation[]>([
    { id: 'conv-1', title: '新对话', createdAt: Date.now(), messages: [] }
  ])
  const [activeId, setActiveId] = useState('conv-1')
  const [draft, setDraft] = useState('')
  const [copiedId, setCopiedId] = useState('')
  const [streamingConvId, setStreamingConvId] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const seqRef = useRef(0)
  const copiedTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (!code) return
    let cancelled = false
    setLoading(true)
    void csrfFetch(`/api/d/clients/${encodeURIComponent(code)}`, { credentials: 'include' })
      .then(async (response) => {
        if (!response.ok) throw new Error('加载网关信息失败')
        const payload = (await response.json().catch(() => ({}))) as {
          data?: ClientDetail
          result?: ClientDetail
        } & Partial<ClientDetail>
        const record = payload.data ?? payload.result ?? (payload as ClientDetail)
        if (cancelled) return
        setDetail(record)
        setLoadError('')
        const routes = record.authRoutes ?? []
        setRouteCode(routes[0]?.code ?? '')
        setAppKeyId(record.appKeyId ?? record.appKeys?.[0]?.id ?? '')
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
      controllerRef.current?.abort()
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
    }
  }, [])

  const activeConversation = useMemo(
    () => conversations.find((item) => item.id === activeId) ?? conversations[0],
    [conversations, activeId]
  )
  const messages = activeConversation?.messages ?? []
  const streaming = streamingConvId !== ''
  const activeStreaming = activeConversation?.id === streamingConvId

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, activeId])

  const routeOptions = useMemo(
    () =>
      (detail?.authRoutes ?? []).map((route) => ({
        value: route.code,
        label: route.alias ? `${route.alias} · ${route.name}` : route.name
      })),
    [detail]
  )

  const appKeyOptions = useMemo(() => {
    const keys = detail?.appKeys ?? []
    if (keys.length === 0 && detail?.appKeyId) {
      return [{ value: detail.appKeyId, label: detail.appKeyId }]
    }
    return keys.map((key) => ({
      value: key.id,
      label: key.name ? `${key.name} · ${key.id}` : key.id
    }))
  }, [detail])

  const currentRouteLabel = routeOptions.find((item) => item.value === routeCode)?.label ?? ''

  const updateConversation = useCallback(
    (id: string, updater: (conversation: Conversation) => Conversation) => {
      setConversations((prev) => prev.map((item) => (item.id === id ? updater(item) : item)))
    },
    []
  )

  const stopStreaming = useCallback(() => {
    controllerRef.current?.abort()
    controllerRef.current = null
    setStreamingConvId('')
    setConversations((prev) =>
      prev.map((conversation) => ({
        ...conversation,
        messages: conversation.messages.map((message) =>
          message.streaming ? { ...message, streaming: false } : message
        )
      }))
    )
  }, [])

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim()
      if (!text || !detail || !routeCode || streamingConvId !== '') return
      const convId = activeConversation?.id ?? conversations[0]?.id
      if (!convId) return

      seqRef.current += 1
      const seq = seqRef.current
      const userId = `u-${seq}`
      const assistantId = `a-${seq}`

      updateConversation(convId, (conversation) => ({
        ...conversation,
        title: conversation.title === '新对话' ? text.slice(0, 24) : conversation.title,
        messages: [
          ...conversation.messages,
          { id: userId, role: 'user', content: text },
          { id: assistantId, role: 'assistant', content: '', streaming: true }
        ]
      }))
      setStreamingConvId(convId)
      setDraft('')

      const controller = new AbortController()
      controllerRef.current = controller
      let acc = ''
      let metaPatch = ''

      const patchAssistant = (patch: Partial<ChatMessage>) => {
        updateConversation(convId, (conversation) => ({
          ...conversation,
          messages: conversation.messages.map((message) =>
            message.id === assistantId ? { ...message, ...patch } : message
          )
        }))
      }

      try {
        await streamClientCall(
          { clientCode: detail.code, routeCode, routeTag: '' },
          text,
          {
            onDelta: (delta) => {
              acc += delta
              patchAssistant({ content: acc })
            },
            onMeta: (meta: DebugStreamMeta) => {
              const total = (meta.tokensIn ?? 0) + (meta.tokensOut ?? 0)
              metaPatch = `Token ${meta.tokensIn}/${meta.tokensOut} · ${total} tokens · 延迟 ${meta.latencyMs}ms`
              patchAssistant({ meta: metaPatch })
            },
            onError: (error: DebugStreamError) => {
              patchAssistant({
                role: 'error',
                content: `调用失败（HTTP ${error.status}）：${error.message}`,
                streaming: false,
                meta: error.requestId ? `请求 ID ${error.requestId}` : undefined
              })
            }
          },
          controller.signal
        )
      } catch (error) {
        if (controller.signal.aborted) {
          patchAssistant({
            streaming: false,
            meta: metaPatch || '已停止生成'
          })
        } else {
          patchAssistant({
            role: 'error',
            content: `调用失败：${error instanceof Error ? error.message : '网络错误'}`,
            streaming: false
          })
        }
      } finally {
        if (controllerRef.current === controller) controllerRef.current = null
        setStreamingConvId('')
        patchAssistant({ streaming: false })
      }
    },
    [activeConversation, conversations, detail, routeCode, streamingConvId, updateConversation]
  )

  const handleCopy = useCallback((messageId: string, content: string) => {
    if (!content) return
    const write = async (): Promise<void> => {
      try {
        await navigator.clipboard.writeText(content)
      } catch {
        const el = document.createElement('textarea')
        el.value = content
        el.style.position = 'fixed'
        el.style.opacity = '0'
        document.body.appendChild(el)
        el.select()
        document.execCommand('copy')
        document.body.removeChild(el)
      }
      setCopiedId(messageId)
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = window.setTimeout(() => setCopiedId(''), 1500)
    }
    void write()
  }, [])

  const createConversation = useCallback(() => {
    if (streamingConvId !== '') stopStreaming()
    const nextId = `conv-${Date.now()}`
    setConversations((prev) => [
      { id: nextId, title: '新对话', createdAt: Date.now(), messages: [] },
      ...prev
    ])
    setActiveId(nextId)
    setDraft('')
  }, [stopStreaming, streamingConvId])

  const selectConversation = useCallback(
    (id: string) => {
      if (id === activeId) return
      if (streamingConvId !== '' && streamingConvId !== id) stopStreaming()
      setActiveId(id)
    },
    [activeId, stopStreaming, streamingConvId]
  )

  const deleteConversation = useCallback(
    (id: string) => {
      if (id === streamingConvId) stopStreaming()
      setConversations((prev) => {
        const rest = prev.filter((item) => item.id !== id)
        const next = rest.length > 0 ? rest : [{ id: `conv-${Date.now()}`, title: '新对话', createdAt: Date.now(), messages: [] }]
        if (id === activeId) setActiveId(next[0]!.id)
        return next
      })
    },
    [activeId, stopStreaming, streamingConvId]
  )

  if (loading) {
    return <div className="gw-chat-state">加载网关信息…</div>
  }
  if (loadError || !detail) {
    return <div className="gw-chat-state is-error">{loadError || '加载网关信息失败'}</div>
  }

  const canSend = routeCode !== '' && appKeyId !== ''

  return (
    <div className="gw-chat-workspace">
      <aside className="gw-chat-sidebar">
        <div className="gw-chat-sidebar-head">
          <div className="gw-chat-brand">
            <span className="gw-chat-brand-mark" aria-hidden="true">
              <Icon name="chat" size="sm" />
            </span>
            <span>网关对话</span>
          </div>
        </div>
        <Button
          variant="default"
          icon="plus"
          text="开启新对话"
          className="gw-chat-new-btn"
          onClick={createConversation}
        />
        <div className="gw-chat-history">
          <div className="gw-chat-history-label">历史对话</div>
          <div className="gw-chat-conv-list">
            {conversations.map((conversation) => (
              <div
                key={conversation.id}
                className={`gw-chat-conv ${conversation.id === activeId ? 'is-active' : ''}`}
              >
                <button
                  type="button"
                  className="gw-chat-conv-main"
                  onClick={() => selectConversation(conversation.id)}
                  title={conversation.title}
                >
                  <span className="gw-chat-conv-title">{conversation.title}</span>
                </button>
                <button
                  type="button"
                  className="gw-chat-conv-del"
                  aria-label="删除对话"
                  title="删除对话"
                  onClick={(event) => {
                    event.stopPropagation()
                    deleteConversation(conversation.id)
                  }}
                >
                  <Icon name="trash-2" size="sm" />
                </button>
              </div>
            ))}
          </div>
        </div>
        <div className="gw-chat-config">
          <div className="gw-chat-config-gateway">
            <div className="gw-chat-config-label">当前网关</div>
            <div className="gw-chat-config-name">{detail.name}</div>
            <div className="gw-chat-config-code">{detail.code}</div>
          </div>
          <div className="gw-chat-config-field">
            <span className="gw-chat-config-label">授权路由</span>
            <Select
              value={routeCode}
              options={routeOptions}
              placeholder="选择授权路由"
              size="small"
              className="gw-chat-select"
              controlClassName="gw-chat-select-control"
              onChange={(value) => setRouteCode(String(value ?? ''))}
            />
          </div>
          <div className="gw-chat-config-field">
            <span className="gw-chat-config-label">AppKey</span>
            <Select
              value={appKeyId}
              options={appKeyOptions}
              placeholder="选择 AppKey"
              size="small"
              className="gw-chat-select"
              controlClassName="gw-chat-select-control"
              onChange={(value) => setAppKeyId(String(value ?? ''))}
            />
          </div>
        </div>
      </aside>

      <section className="gw-chat-main">
        <div className="gw-chat-topbar">
          <div className="gw-chat-topbar-title">{activeConversation?.title || '新对话'}</div>
          <div className="gw-chat-topbar-meta">
            {currentRouteLabel ? (
              <span className="gw-chat-route-chip">
                <span className="gw-chat-route-dot" />
                {currentRouteLabel}
              </span>
            ) : null}
          </div>
        </div>

        <div className="gw-chat-scroll" ref={listRef}>
          <div className="gw-chat-thread">
            {messages.length === 0 ? (
              <div className="gw-chat-empty">
                <div className="gw-chat-empty-avatar">
                  <Icon name="chat" size={22} />
                </div>
                <div className="gw-chat-empty-title">开始对话</div>
                <div className="gw-chat-empty-desc">
                  使用网关 <strong>{detail.name}</strong> 的授权路由测试模型回复与流式输出。
                </div>
                <div className="gw-chat-suggestions">
                  {SUGGESTIONS.map((item) => (
                    <Button
                      key={item}
                      variant="default"
                      size="small"
                      text={item}
                      className="gw-chat-suggestion"
                      disabled={!canSend || streaming}
                      onClick={() => void sendMessage(item)}
                    />
                  ))}
                </div>
              </div>
            ) : (
              messages.map((message) =>
                message.role === 'user' ? (
                  <div key={message.id} className="gw-chat-row is-user">
                    <div className="gw-chat-bubble-user">{message.content}</div>
                    <div className="gw-chat-msg-actions">
                      <Button
                        variant="text"
                        size="small"
                        className="gw-chat-icon-btn"
                        icon={copiedId === message.id ? 'check' : 'copy'}
                        tooltip={copiedId === message.id ? '已复制' : '复制'}
                        onClick={() => handleCopy(message.id, message.content)}
                      />
                    </div>
                  </div>
                ) : (
                  <div key={message.id} className={`gw-chat-row is-assistant ${message.role === 'error' ? 'is-error' : ''}`}>
                    <Avatar kind="agent" fallback="N" className="gw-chat-avatar" />
                    <div className="gw-chat-assistant-body">
                      <div className="gw-chat-assistant-text">
                        {message.role === 'error' ? <ErrorIcon /> : null}
                        {message.content || (message.streaming ? '正在生成…' : '')}
                        {message.streaming ? <span className="gw-chat-cursor" aria-hidden="true" /> : null}
                      </div>
                      {(message.meta || message.content) && !message.streaming ? (
                        <div className="gw-chat-msg-footer">
                          {message.meta ? <span className="gw-chat-msg-meta">{message.meta}</span> : <span />}
                          <div className="gw-chat-msg-actions">
                            <Button
                              variant="text"
                              size="small"
                              className="gw-chat-icon-btn"
                              icon={copiedId === message.id ? 'check' : 'copy'}
                              tooltip={copiedId === message.id ? '已复制' : '复制'}
                              onClick={() => handleCopy(message.id, message.content)}
                            />
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </div>
                )
              )
            )}
          </div>
        </div>

        <div className="gw-chat-composer-wrap">
          <div className="gw-chat-composer-inner">
            <ChatInput
              value={draft}
              placeholder={canSend ? '请输入消息...' : '请先在左侧选择授权路由与 AppKey'}
              disabled={!canSend}
              streaming={activeStreaming}
              onStop={stopStreaming}
              rows={2}
              className="gw-chat-composer"
              onChange={setDraft}
              onSubmit={(value) => void sendMessage(value)}
              toolbarStart={
                currentRouteLabel ? (
                  <span className="gw-chat-composer-chip">
                    <Icon name="sparkles" size="sm" />
                    {currentRouteLabel}
                  </span>
                ) : null
              }
            />
            <div className="gw-chat-composer-foot">内容由 AI 生成，请仔细甄别</div>
          </div>
        </div>
      </section>
    </div>
  )
}
