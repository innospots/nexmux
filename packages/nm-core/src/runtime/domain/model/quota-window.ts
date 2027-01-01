const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000
const TOTAL_WINDOW_MS = 10 * 365 * DAY_MS

export interface QuotaWindow {
  bucket: string
  windowStart: Date
  windowEnd: Date
  windowMs: number
}

export interface QuotaCounterKeyInput {
  ruleId: string
  clientId: string
  metric: string
  quotaType: string
  cycle?: string | null
  at: Date
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function startOfUtcDay(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))
}

function isoWeekStart(at: Date): Date {
  const day = startOfUtcDay(at)
  const weekday = (day.getUTCDay() + 6) % 7
  return new Date(day.getTime() - weekday * DAY_MS)
}

/** Resolve the quota bucket, window start/end and window length in UTC. */
export function resolveQuotaWindow(quotaType: string, cycle: string | null | undefined, at: Date): QuotaWindow {
  if (quotaType === 'TOTAL') {
    return {
      bucket: 'total',
      windowStart: new Date(0),
      windowEnd: new Date(at.getTime() + TOTAL_WINDOW_MS),
      windowMs: TOTAL_WINDOW_MS
    }
  }
  const normalized = (cycle ?? 'day').toLowerCase()
  if (normalized === 'minute') {
    const start = new Date(Math.floor(at.getTime() / MINUTE_MS) * MINUTE_MS)
    const bucket = `${start.getUTCFullYear()}-${pad(start.getUTCMonth() + 1)}-${pad(start.getUTCDate())}T${pad(start.getUTCHours())}:${pad(start.getUTCMinutes())}`
    return { bucket, windowStart: start, windowEnd: new Date(start.getTime() + MINUTE_MS), windowMs: MINUTE_MS }
  }
  if (normalized === 'hour') {
    const start = new Date(Math.floor(at.getTime() / HOUR_MS) * HOUR_MS)
    const bucket = `${start.getUTCFullYear()}-${pad(start.getUTCMonth() + 1)}-${pad(start.getUTCDate())}T${pad(start.getUTCHours())}`
    return { bucket, windowStart: start, windowEnd: new Date(start.getTime() + HOUR_MS), windowMs: HOUR_MS }
  }
  if (normalized === 'week') {
    const start = isoWeekStart(at)
    const end = new Date(start.getTime() + 7 * DAY_MS)
    return {
      bucket: `W${start.getUTCFullYear()}-${pad(start.getUTCMonth() + 1)}-${pad(start.getUTCDate())}`,
      windowStart: start,
      windowEnd: end,
      windowMs: 7 * DAY_MS
    }
  }
  if (normalized === 'month') {
    const start = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1))
    const end = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1))
    return {
      bucket: `${start.getUTCFullYear()}-${pad(start.getUTCMonth() + 1)}`,
      windowStart: start,
      windowEnd: end,
      windowMs: end.getTime() - start.getTime()
    }
  }
  const start = startOfUtcDay(at)
  const end = new Date(start.getTime() + DAY_MS)
  return {
    bucket: `${start.getUTCFullYear()}-${pad(start.getUTCMonth() + 1)}-${pad(start.getUTCDate())}`,
    windowStart: start,
    windowEnd: end,
    windowMs: DAY_MS
  }
}

/** Canonical nm_limit_counter key shared by Runtime quota checks and reconcile jobs. */
export function quotaCounterKey(input: QuotaCounterKeyInput): QuotaWindow & { key: string } {
  const window = resolveQuotaWindow(input.quotaType, input.cycle, input.at)
  return {
    ...window,
    key: `quota:${input.ruleId}:${input.clientId}:${input.metric}:${window.bucket}`
  }
}
