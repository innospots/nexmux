import type { AuditService } from '@comlino/console'

const SENSITIVE_KEY = /(secret|password|passwd|pwd|token|api[-_]?key|apikey|authorization|cookie|credential|private[-_]?key|signature|session)/i
const EMAIL_KEY = /(email|mail)/i
const PHONE_KEY = /(phone|mobile)/i

function redactString(value: string): string {
  if (value.length > 512) return `${value.slice(0, 512)}…[TRUNCATED]`
  return value
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{6,}\b/g, '[REDACTED]')
}

function maskEmail(value: string): string {
  const [user, domain] = value.split('@')
  if (domain === undefined || user === undefined || user === '') return '***'
  return `${user.slice(0, 1)}***@${domain}`
}

function maskPhone(value: string): string {
  return value.length <= 4 ? '***' : `***${value.slice(-4)}`
}

/** Recursively redact sensitive fields/values for audit before/after diff storage. */
export function redactForAudit(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') return redactString(value)
  if (typeof value !== 'object') return value
  if (depth > 8) return '[TRUNCATED]'
  if (Array.isArray(value)) return value.map((item) => redactForAudit(item, depth + 1))
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY.test(key)) {
      result[key] = item === undefined || item === null || item === '' ? item : '[REDACTED]'
      continue
    }
    if (typeof item === 'string' && EMAIL_KEY.test(key)) {
      result[key] = maskEmail(item)
      continue
    }
    if (typeof item === 'string' && PHONE_KEY.test(key)) {
      result[key] = maskPhone(item)
      continue
    }
    result[key] = redactForAudit(item, depth + 1)
  }
  return result
}

export interface AuditDiff {
  changed: string[]
  before: Record<string, unknown>
  after: Record<string, unknown>
}

function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null)
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
    .join(',')}}`
}

/** Compute a redacted before/after diff containing only changed top-level fields. */
export function diffForAudit(before: unknown, after: unknown): AuditDiff {
  const beforeRecord = (redactForAudit(before) ?? {}) as Record<string, unknown>
  const afterRecord = (redactForAudit(after) ?? {}) as Record<string, unknown>
  const keys = [...new Set([...Object.keys(beforeRecord), ...Object.keys(afterRecord)])].sort()
  const diffBefore: Record<string, unknown> = {}
  const diffAfter: Record<string, unknown> = {}
  const changed: string[] = []
  for (const key of keys) {
    const left = beforeRecord[key]
    const right = afterRecord[key]
    if (stable(left) === stable(right)) continue
    changed.push(key)
    if (key in beforeRecord) diffBefore[key] = left
    if (key in afterRecord) diffAfter[key] = right
  }
  return { changed, before: diffBefore, after: diffAfter }
}

/** Persist a redacted before/after diff audit record; no-op when nothing changed. */
export async function recordAuditDiff(
  audit: Pick<AuditService, 'record'> | undefined,
  input: {
    actorId: string
    action: string
    resource: string
    targetId?: string
    before: unknown
    after: unknown
    scopeKey?: string
  }
): Promise<void> {
  if (audit === undefined) return
  const diff = diffForAudit(input.before, input.after)
  if (diff.changed.length === 0) return
  await audit
    .record({
      actorId: input.actorId,
      action: input.action,
      resource: input.resource,
      ...(input.targetId !== undefined ? { targetId: input.targetId } : {}),
      scopeKey: input.scopeKey ?? 'app',
      tenantId: '',
      code: 'OK',
      success: true,
      detail: { diff, redacted: true }
    })
    .catch(() => undefined)
}
