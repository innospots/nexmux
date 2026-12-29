import React from 'react'

export function ChipNode({
  text,
  selected,
  dot,
  onClick,
}: {
  text?: string
  selected?: boolean
  dot?: string
  onClick?: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 ${
        selected
          ? 'border-primary bg-primary text-primary-foreground shadow-sm'
          : 'border-border bg-card hover:bg-accent hover:text-accent-foreground'
      }`}
    >
      {dot ? <span style={{ color: dot, fontSize: 10 }}>●</span> : null}
      {text}
    </button>
  )
}
