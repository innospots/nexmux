import type {
  ClientAppKeyModel,
  ClientConfig,
  ClientModel,
  ClientTemplateModel,
  RouteModel
} from '@nexmux/nm-core'
import type { ChipFilterItem } from '../../shared/domain/vo/common.vo.js'
import { asRecord, includesText, splitList, str } from '../../shared/query.js'
import type {
  AuthRouteRowVo,
  ClientAppKeyVo,
  ClientListResult,
  ClientRecord,
  ClientTemplateListResult,
  ClientTemplateRecord
} from '../domain/vo/access.vo.js'
import {
  quotaRowsOf,
  quotaSpecOf,
  quotaSummaryOf,
  rateLimitRowsOf,
  rateLimitSpecOf,
  rateLimitSummaryOf
} from './access-spec.mapper.js'

export const CLIENT_PROTOCOL_OPTIONS = [
  { value: 'openai-chat', label: 'OpenAI / Chat Completions' },
  { value: 'openai-responses', label: 'OpenAI / Responses' },
  { value: 'openai-embeddings', label: 'OpenAI / Embeddings' },
  { value: 'anthropic-messages', label: 'Anthropic / Messages' },
  { value: 'gemini-generate', label: 'Gemini / GenerateContent' }
]

export function protocolLabelOf(value: string): string {
  return CLIENT_PROTOCOL_OPTIONS.find((option) => option.value === value)?.label ?? value
}

export function normalizeProtocols(raw: unknown, fallbackText = 'OpenAI Chat'): string[] {
  const explicit = Array.isArray(raw) ? raw.map(String) : splitList(raw)
  const cleaned = explicit.map((item) => item.trim()).filter((item) => item !== '')
  if (cleaned.length > 0) {
    return [...new Set(cleaned.map((item) => (CLIENT_PROTOCOL_OPTIONS.some((option) => option.value === item) ? item : protocolFromText(item))))]
  }
  return [protocolFromText(fallbackText)]
}

function protocolFromText(text: string): string {
  const lower = text.toLowerCase()
  if (lower.includes('response')) return 'openai-responses'
  if (lower.includes('embedding')) return 'openai-embeddings'
  if (lower.includes('anthropic') || lower.includes('claude') || lower.includes('message')) return 'anthropic-messages'
  if (lower.includes('gemini')) return 'gemini-generate'
  return 'openai-chat'
}

export function formatDateTime(date: Date | null | undefined): string {
  if (!date) return ''
  const d = new Date(date)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)}`
}

export function formatExpiresAt(date: Date | null | undefined): string {
  return date ? formatDateTime(date) : '长期有效'
}

export function parseExpiresAt(input: unknown): Date | null {
  const text = str(input).trim()
  if (text === '' || text.includes('长期')) return null
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?$/.exec(text)
  const date = match
    ? new Date(`${match[1]}T${match[2]}:${match[3] ?? '00'}Z`)
    : new Date(text)
  return Number.isNaN(date.getTime()) ? null : date
}

export function addDays(base: Date, days: number): Date {
  return new Date(base.getTime() + days * 86_400_000)
}

export function routeIndex(routes: RouteModel[]): Map<string, RouteModel> {
  const byId = new Map<string, RouteModel>()
  for (const route of routes) {
    byId.set(route.routeId, route)
    byId.set(route.code, route)
  }
  return byId
}

export function authRoutesFromGrants(
  grants: Array<{ routeId: string; routeCode?: string; enabled: boolean }>,
  routes: RouteModel[]
): AuthRouteRowVo[] {
  const index = routeIndex(routes)
  return grants.flatMap((grant) => {
    const route = index.get(grant.routeId) ?? (grant.routeCode ? index.get(grant.routeCode) : undefined)
    if (route === undefined) return []
    const memberCount = route.config?.members?.length ?? 0
    return [
      {
        routeId: route.routeId,
        code: route.code,
        name: route.name,
        alias: route.alias,
        typeLabel: memberCount > 1 ? '多模型池' : '单模型',
        path: route.path ?? '/v1/chat/completions'
      }
    ]
  })
}

export function grantsFromRouteIds(
  routeIds: unknown,
  routes: RouteModel[]
): { grants: Array<{ routeId: string; routeCode: string; enabled: boolean }>; missing: string[] } {
  const index = routeIndex(routes)
  const ids = Array.isArray(routeIds) ? routeIds.map(String) : splitList(routeIds)
  const grants: Array<{ routeId: string; routeCode: string; enabled: boolean }> = []
  const missing: string[] = []
  for (const id of ids) {
    const route = index.get(id)
    if (route === undefined) {
      missing.push(id)
      continue
    }
    if (grants.some((grant) => grant.routeId === route.routeId)) continue
    grants.push({ routeId: route.routeId, routeCode: route.code, enabled: true })
  }
  return { grants, missing }
}

export interface ClientLegacyMeta {
  tags?: string[]
  sourceTemplateCode?: string
  sourceTemplateId?: string
  sourceTemplateName?: string
  routeGroupCode?: string
  routeGroupName?: string
  customerName?: string
  gatewayTypeLabel?: string
}

export function clientLegacyOf(config: ClientConfig | null | undefined): ClientLegacyMeta {
  const raw = asRecord((config as Record<string, unknown> | null | undefined)?.legacy)
  return raw as ClientLegacyMeta
}

export function appKeyVoOf(key: ClientAppKeyModel): ClientAppKeyVo {
  return {
    id: key.appKeyId,
    name: key.name ?? '默认密钥',
    status: key.status === 'ACTIVE' ? 'active' : 'disabled',
    statusLabel: key.status === 'ACTIVE' ? '有效' : '已停用',
    version: key.secretVersion,
    createdAt: formatDateTime(new Date(key.createdAt)),
    lastRotatedAt: formatDateTime(key.rotatedAt ? new Date(key.rotatedAt) : new Date(key.createdAt)),
    isDefault: key.isDefault
  }
}

function externalPathOf(model: ClientModel, protocols: string[]): string {
  if (model.externalPath !== null && model.externalPath.trim() !== '') return model.externalPath
  const first = protocols[0] ?? 'openai-chat'
  const suffix =
    first === 'openai-responses'
      ? '/responses'
      : first === 'openai-embeddings'
        ? '/embeddings'
        : first === 'anthropic-messages'
          ? '/messages'
          : '/chat/completions'
  return `/gw/${model.code}/v1${suffix}`
}

export function toClientRecord(
  model: ClientModel,
  keys: ClientAppKeyModel[],
  routes: RouteModel[],
  now = new Date(),
  entryBaseUrl = ''
): ClientRecord {
  const config = model.config
  const legacy = clientLegacyOf(config)
  const expired = model.expiresAt !== null && new Date(model.expiresAt).getTime() < now.getTime()
  const status = expired ? 'expired' : model.status === 'ENABLED' ? 'enabled' : 'disabled'
  const authRoutes = authRoutesFromGrants(config.routeGrants, routes)
  const quotas = quotaRowsOf(config.quotaRules)
  const rateLimits = rateLimitRowsOf(config.rateLimitRules)
  const appKeys = keys.map(appKeyVoOf)
  const defaultKey = keys.find((key) => key.isDefault) ?? keys[0]
  const latestRotated = keys
    .map((key) => new Date(key.rotatedAt ?? key.createdAt).getTime())
    .sort((left, right) => right - left)[0]
  const billingPolicyRaw = asRecord((config as Record<string, unknown>).billingPolicy)
  const billingPolicy = {
    sellPriceBookCode: str(billingPolicyRaw.sellPriceBookCode),
    billingMultiplier: str(billingPolicyRaw.billingMultiplier) || '1'
  }
  const protocols = model.externalProtocols ?? ['openai-chat']
  const protocolLabels = protocols.map(protocolLabelOf)
  const tags = Array.isArray(legacy.tags) ? legacy.tags.map(String) : []
  const expiresAt = formatExpiresAt(model.expiresAt ? new Date(model.expiresAt) : null)
  const record: ClientRecord = {
    id: model.clientId,
    code: model.code,
    name: model.name,
    description: model.description ?? '',
    customerName: model.customerName ?? legacy.customerName ?? '通用客户',
    gatewayTypeLabel: model.gatewayTypeLabel ?? legacy.gatewayTypeLabel ?? 'OpenAI Chat',
    routeGroupCode: legacy.routeGroupCode ?? '',
    routeGroupName: legacy.routeGroupName ?? (authRoutes[0]?.name ? `${authRoutes[0].name}路由组` : '未绑定路由组'),
    entryUrl: entryBaseUrl === ''
      ? `/gw/${model.code}/v1`
      : `${entryBaseUrl.replace(/\/+$/, '')}/gw/${model.code}/v1`,
    tags,
    tagsText: tags.join(' · '),
    status,
    statusLabel: status === 'enabled' ? '启用' : status === 'disabled' ? '停用' : '已过期',
    expiresAt,
    appKeyId: defaultKey?.appKeyId ?? '',
    appKeyVersion: defaultKey?.secretVersion ?? 1,
    appKeys,
    secretLastRotatedAt: latestRotated ? formatDateTime(new Date(latestRotated)) : '',
    templateCode: legacy.sourceTemplateCode ?? '',
    templateName: legacy.sourceTemplateName ?? '',
    authRoutes,
    quotas,
    rateLimits,
    routeCount: authRoutes.length,
    quotaSummary: quotaSummaryOf(quotas),
    rateLimitSummary: rateLimitSummaryOf(rateLimits),
    appKeySummary: '',
    createdAt: formatDateTime(new Date(model.createdAt)),
    updatedAt: formatDateTime(new Date(model.updatedAt)),
    operator: model.updatedBy,
    externalProtocol: protocolLabels.join('、'),
    externalProtocols: protocols,
    externalProtocolLabels: protocolLabels,
    externalProtocolsText: protocolLabels.join('、'),
    externalPath: externalPathOf(model, protocols),
    allowModelList: model.allowModelList,
    quotaSpec: quotaSpecOf(quotas),
    rateLimitSpec: rateLimitSpecOf(rateLimits),
    billingPolicy,
    ...(legacy.sourceTemplateId !== undefined || legacy.sourceTemplateCode !== undefined
      ? {
          sourceTemplateId: legacy.sourceTemplateId ?? '',
          sourceTemplateCode: legacy.sourceTemplateCode ?? ''
        }
      : {})
  }
  record.appKeySummary = `${record.appKeyId} · 到期 ${record.expiresAt} · ${record.routeCount} 路由 · ${record.rateLimitSummary}`
  return record
}

export function toClientListResult(
  all: ClientRecord[],
  query: Record<string, unknown>
): ClientListResult & { page: number; pageSize: number } {
  const status = str(query.status) || 'all'
  const keyword = str(query.keyword).trim()
  const nameKeyword = str(query.name).trim()
  const codeKeyword = str(query.code).trim()
  const tags = splitList(query.tags)
  const filtered = all.filter((item) => {
    if (status !== 'all' && item.status !== status) return false
    if (keyword !== '' && !includesText([item.name, item.code], keyword)) return false
    if (nameKeyword !== '' && !includesText([item.name], nameKeyword)) return false
    if (codeKeyword !== '' && !includesText([item.code], codeKeyword)) return false
    if (tags.length > 0 && !tags.every((tag) => item.tags.includes(tag))) return false
    return true
  })
  const page = Math.max(1, Math.floor(Number(query.page ?? query.pageNo) || 1))
  const pageSize = Math.min(200, Math.max(1, Math.floor(Number(query.pageSize) || 10)))
  const start = (page - 1) * pageSize
  const tagCounts = new Map<string, number>()
  for (const item of all) for (const tag of item.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
  const tagFilters: ChipFilterItem[] = [
    { value: 'all', text: `全部 ${all.length}` },
    ...[...tagCounts.entries()].map(([value, count]) => ({ value, text: `${value} ${count}` }))
  ]
  const statusCounts: Record<string, number> = { enabled: 0, disabled: 0, expired: 0 }
  for (const item of all) statusCounts[item.status] = (statusCounts[item.status] ?? 0) + 1
  return {
    items: filtered.slice(start, start + pageSize),
    total: filtered.length,
    page,
    pageSize,
    counts: {
      all: { enabled: statusCounts.enabled ?? 0, total: all.length },
      status: statusCounts,
      tags: Object.fromEntries(tagCounts)
    },
    filters: { tags: tagFilters }
  }
}

export function toClientTemplateRecord(model: ClientTemplateModel, clients: ClientModel[]): ClientTemplateRecord {
  const snapshot = asRecord(model.snapshot)
  const legacy = asRecord(snapshot.legacy)
  const status = snapshot.status === 'DISABLED' ? 'disabled' : 'enabled'
  const validityType =
    snapshot.validityType === 'fixed' || snapshot.validityType === 'never' ? snapshot.validityType : 'days'
  const validityDays = validityType === 'days' ? Number(snapshot.validityDays ?? 365) || 365 : null
  const validityFixedDate = validityType === 'fixed' ? str(snapshot.validityFixedDate) || null : null
  const validityLabel =
    validityType === 'fixed' ? `固定至 ${validityFixedDate ?? '—'}` : validityType === 'never' ? '永不过期' : `创建后 ${validityDays ?? 0} 天`
  const routeGrants = Array.isArray(snapshot.routeGrants) ? (snapshot.routeGrants as Array<{ routeId: string }>) : []
  const authRoutes = Array.isArray(legacy.authRoutes) ? (legacy.authRoutes as AuthRouteRowVo[]) : []
  const quotaRules = Array.isArray(snapshot.quotaRules) ? (snapshot.quotaRules as ClientConfig['quotaRules']) : []
  const rateRules = Array.isArray(snapshot.rateLimitRules) ? (snapshot.rateLimitRules as ClientConfig['rateLimitRules']) : []
  const quotas = quotaRowsOf(quotaRules)
  const rateLimits = rateLimitRowsOf(rateRules)
  const tags = Array.isArray(legacy.tags) ? legacy.tags.map(String) : []
  const createdCount = clients.filter((client) => {
    const meta = clientLegacyOf(client.config)
    return meta.sourceTemplateId === model.clientTemplateId || meta.sourceTemplateCode === model.code
  }).length
  const base: ClientTemplateRecord = {
    id: model.clientTemplateId,
    code: model.code,
    name: model.name ?? model.code,
    status,
    statusLabel: status === 'enabled' ? '启用' : '停用',
    validityType,
    validityDays,
    validityFixedDate,
    validityLabel,
    authRoutes,
    quotas,
    rateLimits,
    createdClientCount: createdCount,
    routeCount: authRoutes.length || routeGrants.length,
    quotaSummary: quotaSummaryOf(quotas),
    rateLimitSummary: rateLimitSummaryOf(rateLimits),
    policySummary: '',
    tags,
    tagsText: tags.join(' · '),
    description: model.description ?? '',
    ...(legacy.customerName !== undefined ? { targetCustomerType: str(legacy.customerName) } : {}),
    gatewayTypeLabel: str(legacy.gatewayTypeLabel) || 'OpenAI Chat',
    routeGroupSummary: str(legacy.routeGroupSummary),
    externalProtocols: Array.isArray(snapshot.externalProtocols) ? snapshot.externalProtocols.map(String) : undefined,
    externalPath: snapshot.externalPath !== undefined ? str(snapshot.externalPath) : undefined,
    allowModelList: snapshot.allowModelList !== false,
    ...(legacy.sourceClientCode !== undefined ? { sourceClientCode: str(legacy.sourceClientCode) } : {}),
    createdAt: formatDateTime(new Date(model.createdAt)),
    updatedAt: formatDateTime(new Date(model.updatedAt)),
    operator: model.createdBy,
    quotaSpec: quotaSpecOf(quotas),
    rateLimitSpec: rateLimitSpecOf(rateLimits)
  }
  base.policySummary = `${base.routeCount} 路由 · ${base.quotaSummary} · ${base.rateLimitSummary}`
  return base
}

export function toClientTemplateListResult(
  items: ClientTemplateRecord[],
  query: Record<string, unknown>
): ClientTemplateListResult & { page: number; pageSize: number } {
  const status = str(query.status) || 'all'
  const keyword = str(query.keyword).trim()
  const tags = splitList(query.tags)
  const filtered = items.filter((item) => {
    if (status !== 'all' && item.status !== status) return false
    if (keyword !== '' && !includesText([item.name, item.code], keyword)) return false
    if (tags.length > 0 && !tags.every((tag) => item.tags.includes(tag))) return false
    return true
  })
  const page = Math.max(1, Math.floor(Number(query.page ?? query.pageNo) || 1))
  const pageSize = Math.min(200, Math.max(1, Math.floor(Number(query.pageSize) || 10)))
  const start = (page - 1) * pageSize
  const tagCounts = new Map<string, number>()
  for (const item of items) for (const tag of item.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
  const enabled = items.filter((item) => item.status === 'enabled').length
  return {
    items: filtered.slice(start, start + pageSize),
    total: filtered.length,
    page,
    pageSize,
    counts: {
      all: { enabled, total: items.length },
      status: { enabled, disabled: items.length - enabled },
      tags: Object.fromEntries(tagCounts)
    },
    filters: {
      status: [
        { value: 'all', text: `全部 ${items.length}` },
        { value: 'enabled', text: `已启用 ${enabled}` },
        { value: 'disabled', text: `已停用 ${items.length - enabled}` }
      ],
      tags: [
        { value: 'all', text: `全部 ${items.length}` },
        ...[...tagCounts.entries()].map(([value, count]) => ({ value, text: `${value} ${count}` }))
      ]
    }
  }
}
