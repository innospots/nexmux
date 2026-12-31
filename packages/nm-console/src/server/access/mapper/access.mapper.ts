import type {
  AuthRouteRowVo,
  ClientAppKeyVo,
  ClientListResult,
  ClientRecord,
  ClientTemplateListResult,
  ClientTemplateRecord,
  QuotaRowVo,
  RateLimitRowVo
} from '../domain/vo/access.vo.js'
import type { MockStore } from '../../mock/store.js'
import { includesText, splitList } from '../../shared/query.js'
import type { ChipFilterItem } from '../../shared/domain/vo/common.vo.js'

const QUOTA_TYPE_LABELS: Record<string, string> = {
  lifetime: '总额度',
  cyclic: '循环配额'
}
const QUOTA_METRIC_LABELS: Record<string, string> = {
  TOTAL_TOKEN: '总 Token',
  INPUT_TOKEN: '输入 Token',
  OUTPUT_TOKEN: '输出 Token'
}
const QUOTA_MODE_LABELS: Record<string, string> = {
  soft: '软限制',
  hard: '硬限制'
}
const RATE_LIMIT_TYPE_LABELS: Record<string, string> = {
  RPM: 'RPM',
  TPM: 'TPM',
  CONCURRENT: '并发数'
}
const CYCLE_UNIT_LABELS: Record<string, string> = {
  minute: '每分钟',
  hour: '每小时',
  day: '每天',
  week: '每周',
  month: '每月'
}

function thousands(value: number): string {
  return Math.round(value).toLocaleString('en-US')
}

export function cycleLabelOf(unit: string | null, value: number | null): string | null {
  if (unit === null) return null
  if (unit === 'day') return value === 1 ? '每天' : `每 ${value} 天`
  if (unit === 'month') return value === 1 ? '每月' : `每 ${value} 个月`
  if (unit === 'week') return value === 1 ? '每周' : `每 ${value} 周`
  if (unit === 'hour') return value === 1 ? '每小时' : `每 ${value} 小时`
  if (unit === 'minute') return value === 1 ? '每分钟' : `每 ${value} 分钟`
  return CYCLE_UNIT_LABELS[unit] ?? unit
}

function parseJsonArray(spec: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(spec)) return spec.map((item) => (item && typeof item === 'object' ? (item as Record<string, unknown>) : {}))
  if (typeof spec === 'string' && spec.trim() !== '') {
    try {
      const parsed = JSON.parse(spec) as unknown
      if (Array.isArray(parsed)) return parsed.map((item) => (item && typeof item === 'object' ? (item as Record<string, unknown>) : {}))
    } catch {
      return []
    }
  }
  return []
}

export function buildQuotaRows(spec: unknown, previous: QuotaRowVo[] = []): QuotaRowVo[] {
  return parseJsonArray(spec).flatMap((raw) => {
    const name = typeof raw.name === 'string' ? raw.name : ''
    if (name === '') return []
    const quotaType = typeof raw.quotaType === 'string' ? raw.quotaType : 'lifetime'
    const metric = typeof raw.metric === 'string' ? raw.metric : 'TOTAL_TOKEN'
    const mode = typeof raw.mode === 'string' ? raw.mode : 'soft'
    const limit = typeof raw.limit === 'number' ? raw.limit : Number(raw.limit ?? 0) || 0
    const cyclic = quotaType === 'cyclic'
    const cycleUnit = cyclic ? (typeof raw.cycleUnit === 'string' ? raw.cycleUnit : 'day') : null
    const cycleValue = cyclic ? (typeof raw.cycleValue === 'number' ? raw.cycleValue : Number(raw.cycleValue ?? 1) || 1) : null
    const prev = previous.find((item) => item.name === name)
    return [
      {
        name,
        quotaType,
        quotaTypeLabel: QUOTA_TYPE_LABELS[quotaType] ?? quotaType,
        metric,
        metricLabel: QUOTA_METRIC_LABELS[metric] ?? metric,
        limit,
        limitText: thousands(limit),
        mode,
        modeLabel: QUOTA_MODE_LABELS[mode] ?? mode,
        cycleUnit,
        cycleValue,
        cycleLabel: cycleLabelOf(cycleUnit, cycleValue),
        status: typeof raw.status === 'string' && raw.status !== '' ? raw.status : (prev?.status ?? 'enabled'),
        usageUsed: prev?.usageUsed ?? null,
        usagePercent: prev?.usagePercent ?? null,
        nextResetAt: prev?.nextResetAt ?? null
      }
    ]
  })
}

export function buildRateLimitRows(spec: unknown, previous: RateLimitRowVo[] = []): RateLimitRowVo[] {
  return parseJsonArray(spec).flatMap((raw) => {
    const name = typeof raw.name === 'string' ? raw.name : ''
    if (name === '') return []
    const limitType = typeof raw.limitType === 'string' ? raw.limitType : 'RPM'
    const limit = typeof raw.limit === 'number' ? raw.limit : Number(raw.limit ?? 0) || 0
    const burst = limitType === 'CONCURRENT' ? null : (typeof raw.burst === 'number' ? raw.burst : Number(raw.burst ?? 0) || null)
    const scopeAll = raw.scope !== 'routes' && raw.scopeAll !== false
    const scopeRoutes = scopeAll ? [] : Array.isArray(raw.scopeRoutes) ? raw.scopeRoutes.map(String) : []
    const prev = previous.find((item) => item.name === name)
    return [
      {
        name,
        limitType,
        limitTypeLabel: RATE_LIMIT_TYPE_LABELS[limitType] ?? limitType,
        limit,
        limitText: thousands(limit),
        burst,
        scopeAll,
        scopeRoutes,
        scopeLabel: scopeAll ? '全部授权路由' : scopeRoutes.length === 0 ? '—' : `${scopeRoutes.length} 条路由`,
        status: typeof raw.status === 'string' && raw.status !== '' ? raw.status : (prev?.status ?? 'enabled')
      }
    ]
  })
}

export function quotaSpecOf(quotas: QuotaRowVo[]): string {
  return JSON.stringify(
    quotas.map((quota) => ({
      name: quota.name,
      quotaType: quota.quotaType,
      metric: quota.metric,
      limit: quota.limit,
      mode: quota.mode,
      ...(quota.quotaType === 'cyclic'
        ? { cycleUnit: quota.cycleUnit, cycleValue: quota.cycleValue }
        : {})
    }))
  )
}

export function rateLimitSpecOf(rateLimits: RateLimitRowVo[]): string {
  return JSON.stringify(
    rateLimits.map((rateLimit) => ({
      name: rateLimit.name,
      limitType: rateLimit.limitType,
      limit: rateLimit.limit,
      ...(rateLimit.burst !== null ? { burst: rateLimit.burst } : {}),
      scope: rateLimit.scopeAll ? 'all' : 'routes',
      scopeRoutes: rateLimit.scopeRoutes
    }))
  )
}

export function authRoutesFromIds(store: MockStore, rawIds: unknown): AuthRouteRowVo[] {
  const ids = Array.isArray(rawIds) ? rawIds.map(String) : splitList(rawIds)
  return ids.flatMap((id) => {
    const route = store.state.routes.find((item) => item.id === id || item.code === id)
    if (!route) return []
    return [
      {
        routeId: route.id,
        code: route.code,
        name: route.name,
        alias: route.alias,
        typeLabel: route.typeLabel,
        path: route.path
      }
    ]
  })
}

export function quotaSummaryOf(quotas: QuotaRowVo[]): string {
  if (quotas.length === 0) return '不限'
  return quotas.map((quota) => (quota.quotaType === 'cyclic' ? quota.cycleLabel ?? '循环' : '总')).join(' · ')
}

export function rateLimitSummaryOf(rateLimits: RateLimitRowVo[]): string {
  if (rateLimits.length === 0) return '不限'
  const first = rateLimits[0]!
  return first.limitType === 'CONCURRENT' ? `${first.limitText} 并发` : `${first.limitText} ${first.limitType}`
}

function appKeySummaryOf(record: ClientRecord): string {
  return `${record.appKeyId} · 到期 ${record.expiresAt} · ${record.routeCount} 路由 · ${record.rateLimitSummary}`
}

/** Derived or stored AppKey rows for a gateway. */
export function clientAppKeysOf(record: ClientRecord): ClientAppKeyVo[] {
  if (Array.isArray(record.appKeys) && record.appKeys.length > 0) {
    return record.appKeys.map((key, index) => ({
      ...key,
      statusLabel: key.statusLabel || (key.status === 'disabled' ? '已停用' : '有效'),
      version: key.version || 1,
      isDefault: key.isDefault ?? index === 0
    }))
  }
  return [
    {
      id: record.appKeyId,
      name: '默认密钥',
      status: 'active',
      statusLabel: '有效',
      version: record.appKeyVersion ?? 1,
      createdAt: record.createdAt,
      lastRotatedAt: record.secretLastRotatedAt,
      isDefault: true
    }
  ]
}

/** Supported gateway external protocol types (multi-select). */
export const CLIENT_PROTOCOL_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'openai-chat', label: 'OpenAI / Chat Completions' },
  { value: 'openai-responses', label: 'OpenAI / Responses' },
  { value: 'openai-embeddings', label: 'OpenAI / Embeddings' },
  { value: 'anthropic-messages', label: 'Anthropic / Messages' },
  { value: 'gemini-generate', label: 'Gemini / GenerateContent' }
]

export function protocolLabelOf(value: string): string {
  return CLIENT_PROTOCOL_OPTIONS.find((option) => option.value === value)?.label ?? value
}

function protocolTypeFromText(text: string): string {
  const lower = text.toLowerCase()
  if (lower.includes('response')) return 'openai-responses'
  if (lower.includes('embedding')) return 'openai-embeddings'
  if (lower.includes('anthropic') || lower.includes('claude') || lower.includes('message')) return 'anthropic-messages'
  if (lower.includes('gemini')) return 'gemini-generate'
  return 'openai-chat'
}

export function normalizeClientProtocols(
  record: Pick<ClientRecord, 'externalProtocols' | 'externalProtocol' | 'gatewayTypeLabel'>
): string[] {
  const explicit = Array.isArray(record.externalProtocols)
    ? record.externalProtocols.map((item) => String(item).trim()).filter((item) => item !== '')
    : []
  if (explicit.length > 0) {
    return [...new Set(explicit.map((item) => (CLIENT_PROTOCOL_OPTIONS.some((option) => option.value === item) ? item : protocolTypeFromText(item))))]
  }
  const legacy = (record.externalProtocol ?? '').trim()
  if (legacy !== '') {
    const direct = CLIENT_PROTOCOL_OPTIONS.find((option) => option.value === legacy)
    return [direct ? direct.value : protocolTypeFromText(legacy)]
  }
  return [protocolTypeFromText(record.gatewayTypeLabel ?? 'OpenAI Chat')]
}

function externalPathOf(record: ClientRecord): string {
  if (record.externalPath !== undefined && record.externalPath.trim() !== '') return record.externalPath
  const label = (record.gatewayTypeLabel ?? 'OpenAI Chat').toLowerCase()
  const suffix = label.includes('responses')
    ? '/responses'
    : label.includes('embedding')
      ? '/embeddings'
      : label.includes('claude') || label.includes('anthropic')
        ? '/messages'
        : '/chat/completions'
  return `/gw/${record.code}/v1${suffix}`
}

/** Derive display fields and expired state for one client record. */
export function toClientRecord(record: ClientRecord, nowDate = '2026-12-28'): ClientRecord {
  const expired = record.status === 'enabled' && record.expiresAt.slice(0, 10) < nowDate && !record.expiresAt.includes('长期')
  const status = expired ? 'expired' : record.status
  const protocolTypes = normalizeClientProtocols(record)
  const protocolLabels = protocolTypes.map(protocolLabelOf)
  const base: ClientRecord = {
    ...record,
    status,
    statusLabel: status === 'enabled' ? '启用' : status === 'disabled' ? '停用' : '已过期',
    customerName: record.customerName ?? '通用客户',
    gatewayTypeLabel: record.gatewayTypeLabel ?? 'OpenAI Chat',
    routeGroupCode: record.routeGroupCode ?? '',
    routeGroupName: record.routeGroupName ?? (record.authRoutes[0]?.name ? `${record.authRoutes[0].name}路由组` : '未绑定路由组'),
    entryUrl: record.entryUrl ?? `https://api.nexmux.local/gw/${record.code}/v1`,
    externalProtocol: protocolLabels.join('、'),
    externalProtocols: protocolTypes,
    externalProtocolLabels: protocolLabels,
    externalProtocolsText: protocolLabels.join('、'),
    externalPath: externalPathOf(record),
    allowModelList: record.allowModelList ?? true,
    appKeys: clientAppKeysOf(record),
    description: record.description ?? '',
    routeCount: record.authRoutes.length,
    quotaSummary: quotaSummaryOf(record.quotas),
    rateLimitSummary: rateLimitSummaryOf(record.rateLimits)
  }
  return { ...base, appKeySummary: appKeySummaryOf(base) }
}

export function toTemplateRecord(record: ClientTemplateRecord): ClientTemplateRecord {
  const validityLabel =
    record.validityType === 'fixed'
      ? `固定至 ${record.validityFixedDate ?? '—'}`
      : record.validityType === 'never'
        ? '永不过期'
        : `创建后 ${record.validityDays ?? 0} 天`
  const base: ClientTemplateRecord = {
    ...record,
    statusLabel: record.status === 'enabled' ? '启用' : '停用',
    validityLabel,
    routeCount: record.authRoutes.length,
    quotaSummary: quotaSummaryOf(record.quotas),
    rateLimitSummary: rateLimitSummaryOf(record.rateLimits)
  }
  return {
    ...base,
    policySummary: `${base.routeCount} 路由 · ${base.quotaSummary} · ${base.rateLimitSummary}`
  }
}

export function toClientListResult(store: MockStore, query: Record<string, unknown>): ClientListResult {
  const all = store.state.clients.map((item) => toClientRecord(item))
  const status = typeof query.status === 'string' && query.status !== '' ? query.status : 'all'
  const keyword = typeof query.keyword === 'string' ? query.keyword.trim() : ''
  const nameKeyword = typeof query.name === 'string' ? query.name.trim() : ''
  const codeKeyword = typeof query.code === 'string' ? query.code.trim() : ''
  const tags = splitList(query.tags)
  const filtered = all.filter((item) => {
    if (status !== 'all' && item.status !== status) return false
    if (keyword !== '' && !includesText([item.name, item.code], keyword)) return false
    if (nameKeyword !== '' && !includesText([item.name], nameKeyword)) return false
    if (codeKeyword !== '' && !includesText([item.code], codeKeyword)) return false
    if (tags.length > 0 && !tags.every((tag) => item.tags.includes(tag))) return false
    return true
  })
  const tagCounts = new Map<string, number>()
  for (const item of all) for (const tag of item.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
  const allTags: ChipFilterItem[] = [
    { value: 'all', text: `全部 ${all.length}` },
    ...[...tagCounts.entries()].map(([value, count]) => ({ value, text: `${value} ${count}` }))
  ]
  const statusCounts: Record<string, number> = { enabled: 0, disabled: 0, expired: 0 }
  for (const item of all) statusCounts[item.status] = (statusCounts[item.status] ?? 0) + 1
  return {
    items: filtered,
    total: filtered.length,
    counts: {
      all: { enabled: statusCounts.enabled ?? 0, total: all.length },
      status: statusCounts,
      tags: Object.fromEntries(tagCounts)
    },
    filters: { tags: allTags }
  }
}

export function toTemplateListResult(store: MockStore, query: Record<string, unknown>): ClientTemplateListResult {
  const all = store.state.templates.map(toTemplateRecord)
  const status = typeof query.status === 'string' && query.status !== '' ? query.status : 'all'
  const keyword = typeof query.keyword === 'string' ? query.keyword.trim() : ''
  const tags = splitList(query.tags)
  const filtered = all.filter((item) => {
    if (status !== 'all' && item.status !== status) return false
    if (keyword !== '' && !includesText([item.name, item.code], keyword)) return false
    if (tags.length > 0 && !tags.every((tag) => item.tags.includes(tag))) return false
    return true
  })
  const enabled = all.filter((item) => item.status === 'enabled').length
  const tagCounts = new Map<string, number>()
  for (const item of all) for (const tag of item.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
  return {
    items: filtered,
    total: filtered.length,
    counts: {
      all: { enabled, total: all.length },
      status: { enabled, disabled: all.length - enabled },
      tags: Object.fromEntries(tagCounts)
    },
    filters: {
      status: [
        { value: 'all', text: `全部 ${all.length}` },
        { value: 'enabled', text: `已启用 ${enabled}`, dot: '#22c55e' },
        { value: 'disabled', text: `已停用 ${all.length - enabled}`, dot: '#94a3b8' }
      ],
      tags: [
        { value: 'all', text: `全部 ${all.length}` },
        ...[...tagCounts.entries()].map(([value, count]) => ({ value, text: `${value} ${count}` }))
      ]
    }
  }
}
