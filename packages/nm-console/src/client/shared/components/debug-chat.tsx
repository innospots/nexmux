import React, { useEffect, useRef, useState } from 'react'
import { Button, ChatInput } from '@pactor-app/ui'

export interface DebugChatMessage {
  id: string
  role: 'user' | 'assistant' | 'error'
  content: string
  round?: { id?: string }
  meta?: string
  streaming?: boolean
}

const ROLE_CONFIG: Record<DebugChatMessage['role'], { label: string; dot: string }> = {
  user: { label: '你', dot: 'bg-primary' },
  assistant: { label: '助手', dot: 'bg-emerald-500' },
  error: { label: '错误', dot: 'bg-red-500' },
}

export interface DebugChatProps {
  messages?: DebugChatMessage[]
  sendDisabled?: boolean
  placeholder?: string
  streaming?: boolean
  selectedRoundId?: string
  emptyHint?: string
  onSend?: (event?: unknown) => void
  onStop?: (event?: unknown) => void
  onClear?: (event?: unknown) => void
  onSelectRound?: (event?: unknown) => void
}

export function DebugChat({
  messages,
  sendDisabled,
  placeholder,
  streaming,
  selectedRoundId,
  emptyHint,
  onSend,
  onStop,
  onClear,
  onSelectRound,
}: DebugChatProps) {
  const [draft, setDraft] = useState('')
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages])

  const handleSubmit = (text: string) => {
    onSend?.(text)
    setDraft('')
  }

  return (
    <div className="debug-chat-root flex min-h-[420px] flex-col gap-3">
      <div
        ref={listRef}
        className="debug-chat-list h-[52vh] min-h-[320px] overflow-y-auto rounded-lg border bg-background p-4"
      >
        {!messages || messages.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            {emptyHint ?? '暂无对话，输入消息开始调试'}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {messages.map((msg) => {
              const cfg = ROLE_CONFIG[msg.role] ?? ROLE_CONFIG.assistant
              const clickable = !!msg.round && !!onSelectRound
              const selected = !!msg.round?.id && msg.round.id === selectedRoundId
              return (
                <div
                  key={msg.id}
                  className={`rounded-lg p-1 ${clickable ? 'cursor-pointer' : ''} ${
                    selected ? 'ring-1 ring-primary' : ''
                  }`}
                  onClick={clickable ? () => onSelectRound?.(msg.round) : undefined}
                >
                  <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <span className={`size-2 rounded-full ${cfg.dot}`} />
                    {cfg.label}
                    {msg.streaming && <span className="text-muted-foreground/70">（生成中…）</span>}
                  </div>
                  <div
                    className={`whitespace-pre-wrap rounded-md px-3 py-2 text-sm leading-6 ${
                      msg.role === 'user'
                        ? 'bg-muted'
                        : msg.role === 'error'
                          ? 'text-red-600 [data-pactor-theme=dark]:text-red-400'
                          : ''
                    }`}
                  >
                    {msg.content}
                    {msg.streaming && <span className="ml-0.5 inline-block animate-pulse">▍</span>}
                  </div>
                  {msg.meta && <div className="mt-1 px-1 text-xs text-muted-foreground">{msg.meta}</div>}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {streaming && onStop && (
        <div className="flex justify-center">
          <Button text="停止生成" size="small" onClick={() => onStop()} />
        </div>
      )}

      <ChatInput
        value={draft}
        placeholder={placeholder ?? '输入消息...'}
        disabled={sendDisabled || streaming}
        onChange={setDraft}
        onSubmit={handleSubmit}
      />

      <div className="flex justify-end">
        <Button
          text="清空对话"
          size="small"
          disabled={!messages || messages.length === 0}
          onClick={() => onClear?.()}
        />
      </div>
    </div>
  )
}
