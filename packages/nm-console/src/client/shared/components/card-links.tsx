import React, { type CSSProperties, type ReactNode } from 'react'
import { useOptionalRenderer } from '@pactor-app/ui'

const MODULE_BASE = '/console'

function withModuleBase(href: string): string {
  if (!href.startsWith('/') || href.startsWith('//')) return href
  if (href === MODULE_BASE || href.startsWith(`${MODULE_BASE}/`)) return href
  return `${MODULE_BASE}${href}`
}

/** Whole-card click navigates to a detail route; inner controls keep their own events. */
export function CardLink({ href, children }: { href?: string; children?: ReactNode }) {
  const renderer = useOptionalRenderer()
  const navigate = (): void => {
    if (!href) return
    const to = withModuleBase(href)
    if (renderer === null) {
      window.location.assign(to)
      return
    }
    void renderer.engine.execute({ action: 'navigate', params: { to } })
  }
  return (
    <div
      className="h-full"
      onClick={(event) => {
        if ((event.target as HTMLElement).closest("button, a, input, [role='switch']")) return
        navigate()
      }}
    >
      {children}
    </div>
  )
}

export function StatusToggleIcon({ enabled }: { enabled?: boolean }) {
  return enabled ? (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style={{ color: 'var(--primary)' }}>
      <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M7 5.5 10.5 8 7 10.5Z" fill="currentColor" />
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style={{ color: 'var(--muted-foreground)' }}>
      <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M4.5 4.5 11.5 11.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

export function TextLink({
  text,
  className,
  style,
  onClick,
}: {
  text?: string
  className?: string
  style?: CSSProperties
  onClick?: () => void
}) {
  return (
    <span
      role="button"
      tabIndex={0}
      className={className}
      style={{ cursor: 'pointer', ...style }}
      onClick={(event) => {
        event.stopPropagation()
        onClick?.()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          event.stopPropagation()
          onClick?.()
        }
      }}
    >
      {text}
    </span>
  )
}
