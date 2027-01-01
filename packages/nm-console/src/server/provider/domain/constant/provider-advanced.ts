/** UI default advanced settings shared by every provider. */
export const DEFAULT_PROVIDER_ADVANCED: Record<string, unknown> = {
  keyItems: [],
  keyStrategy: 'round_robin',
  selectedModelIds: [],
  lastPulledAt: '',
  modelSettings: {},
  contextWindow: '128k',
  maxOutput: '32k',
  maxImagesPerRequest: '8',
  imageSize: 'origin',
  compressionThreshold: '500k',
  firstTokenTimeoutMs: '',
  errorHandler: 'gateway',
  streaming: 'default',
  temperature: '0.7',
  topP: '0.95',
  maxTokensParam: '4096',
  reasoningEffort: '—',
  routeStrategy: 'weighted',
  failoverEnabled: true,
  retryCount: 0,
  retryStatusCodes: '',
  pausePolicy: 'quota_or_ratelimit',
  pauseDuration: 'provider',
  alternateUrls: '',
  connectTo: '',
  maxConcurrent: '不限制',
  maxAccount: '不限制',
  maxRpm: '不限制',
  maxSessions: '不限制',
  queueLimit: '不限',
  queueWait: '一直等',
  priceMultiplier: '1',
  rechargeDiscount: '0.01',
  billingMode: 'auto',
  timeMultipliers: [],
  freeForMe: false,
  balanceMethod: 'GET',
  balanceUrl: '',
  balanceField: 'data.balance',
  balanceInterval: '1m',
  quotaGroups: '',
  accountBalanceToken: '',
  headers: '',
  extraBody: '',
  passResponseHeaders: '',
  passRequestHeaders: '',
  proxyMode: 'global',
  proxyUrl: '',
  userAgentForProvider: true,
  privacyMasking: false
}

export const ADVANCED_KEYS = Object.keys(DEFAULT_PROVIDER_ADVANCED)

const SECRET_KEY_PATTERN = /(secret|api[-_]?key|token|password|credential)/i

/** Remove secret-shaped keys before persisting free-form advanced settings. */
export function sanitizeAdvanced(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
  const result: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY_PATTERN.test(key)) continue
    result[key] = sanitizeValue(entry)
  }
  return result
}

function sanitizeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => sanitizeValue(item))
  if (value !== null && typeof value === 'object') return sanitizeAdvanced(value)
  return value
}

/** Extract advanced settings from a legacy create/save request body. */
export function pickAdvanced(rawBody: Record<string, unknown>): Record<string, unknown> | undefined {
  const nested =
    rawBody.advanced !== null && typeof rawBody.advanced === 'object' && !Array.isArray(rawBody.advanced)
      ? sanitizeAdvanced(rawBody.advanced)
      : {}
  const picked: Record<string, unknown> = { ...nested }
  for (const key of ADVANCED_KEYS) {
    if (rawBody[key] === undefined || SECRET_KEY_PATTERN.test(key)) continue
    const value = rawBody[key]
    if (value === undefined || value === null || value === '') continue
    picked[key] = sanitizeValue(value)
  }
  return Object.keys(picked).length > 0 ? picked : undefined
}

const DAY_LABELS: Record<string, string> = {
  mon: '周一',
  tue: '周二',
  wed: '周三',
  thu: '周四',
  fri: '周五',
  sat: '周六',
  sun: '周日'
}

/** Render the provider advanced time multiplier summary for detail views. */
export function formatTimeMultipliers(raw: unknown): string {
  if (!Array.isArray(raw) || raw.length === 0) return ''
  const parts: string[] = []
  for (const item of raw) {
    if (item === null || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const days = Array.isArray(row.days)
      ? row.days.map((day) => DAY_LABELS[String(day)] ?? String(day)).join('、')
      : ''
    const period = `${days === '' ? '每天' : days} ${String(row.start ?? '')}-${String(row.end ?? '')}`
    const rate = `×${String(row.rate ?? '1')}`
    const scope =
      row.scope === 'models' && Array.isArray(row.modelIds) && row.modelIds.length > 0
        ? `指定模型（${row.modelIds.map(String).join('、')}）`
        : '整体'
    parts.push(`${period} ${rate} · ${scope}`)
  }
  return parts.join('；')
}

export function maskApiKey(raw: string): string {
  const secret = raw.trim()
  if (secret.length <= 8) return '••••••••'
  return `${secret.slice(0, 3)}••••••••${secret.slice(-4)}`
}

export function maskApiKeys(rawApiKeys: string): string {
  const lines = rawApiKeys
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length === 0) return ''
  return `•••••••• (${lines.length} 个密钥)`
}
