import React, { type ReactNode } from 'react'

/**
 * Native <details> collapsible section used by long settings forms.
 *
 * Children stay mounted while collapsed so Pactor Form values keep
 * participating in submit; each section opens and closes independently.
 */
export function CollapsibleSection({
  index,
  title,
  hint,
  badge,
  defaultOpen,
  children,
}: {
  index?: string
  title?: string
  hint?: string
  badge?: string
  defaultOpen?: boolean
  children?: ReactNode
}) {
  return (
    <details className="provider-section" open={defaultOpen === true ? true : undefined}>
      <summary className="provider-section-summary">
        {index ? <span className="provider-section-index">{index}</span> : null}
        <span className="provider-section-heading">
          <span className="provider-section-title-row">
            <span className="provider-section-title">{title ?? ''}</span>
            {badge ? <span className="provider-section-badge">{badge}</span> : null}
          </span>
          {hint ? <span className="provider-section-hint">{hint}</span> : null}
        </span>
        <span className="provider-section-chevron" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </summary>
      <div className="provider-section-body">{children}</div>
    </details>
  )
}
