import React from 'react'

const STATUS_LABELS: Record<string, string> = {
  enabled: '● 启用',
  disabled: '● 停用',
  expired: '● 已过期',
  draft: '草稿',
  available: '● 可用',
  unavailable: '● 不可用',
  启用: '● 启用',
  停用: '● 停用',
  已过期: '● 已过期',
  草稿: '草稿',
  可用: '● 可用',
  不可用: '● 不可用',
}

const BASE =
  'inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap'

export function StatusBadge({ status }: { status?: string }) {
  const enabled = status === 'enabled' || status === '启用'
  const available = status === 'available' || status === '可用'
  const unavailable = status === 'unavailable' || status === '不可用'
  const expired = status === 'expired' || status === '已过期'
  const text = STATUS_LABELS[status ?? ''] ?? `● ${status ?? '—'}`
  return (
    <span
      data-slot="badge"
      className={`${BASE} ${
        enabled || available
          ? 'badge-enabled border-transparent bg-primary text-primary-foreground'
          : unavailable
            ? 'badge-unavailable border-transparent'
            : expired
              ? 'border-amber-500/45 bg-amber-500/15 text-amber-600 [data-pactor-theme=dark]:text-amber-400'
              : 'border-transparent bg-secondary text-secondary-foreground'
      }`}
    >
      {text}
    </span>
  )
}
