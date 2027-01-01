import type { RouteConfig, RouteMember, RouteModel, RouteVersionModel, ProviderModelView } from '@nexmux/nm-core'
import type { ChipFilterItem } from '../../shared/domain/vo/common.vo.js'
import { includesText, splitList, str } from '../../shared/query.js'
import {
  ROUTE_STATUS_LABELS,
  ROUTE_STRATEGY_LABELS,
  ROUTE_TYPE_LABELS
} from '../domain/constant/route-labels.js'
import type {
  RouteGroupConfigVo,
  RouteListResult,
  RouteModelRowVo,
  RouteRecord,
  RouteRuleVo,
  RouteVersionVo
} from '../domain/vo/route.vo.js'

export interface ModelMeta {
  providerModelId: string
  providerCode: string
  providerName: string
  upstreamModelId: string
  modelFamily: string
  displayName: string | null
  enabled: boolean
  contextWindow: number | null
}

export interface RouteLegacyMeta {
  groupConfig?: Partial<RouteGroupConfigVo> & Record<string, unknown>
  candidates?: Array<Record<string, unknown>>
  tags?: string[]
  stickySession?: boolean
  healthFilter?: boolean
  description?: string
  strategy?: string
  type?: string
  publishedRouteSpec?: Record<string, unknown> | null
}

export interface StoredRouteConfig extends RouteConfig {
  legacy?: RouteLegacyMeta
}

export type ModelIndex = Map<string, ModelMeta>

export function modelIndexFromCatalog(
  entries: Array<{
    modelFamily: string
    providers: Array<{
      providerModelId: string
      providerCode: string
      providerName: string
      upstreamModelId: string
      enabled: boolean
      contextWindow: number | null
    }>
  }>,
  views: ProviderModelView[]
): ModelIndex {
  const display = new Map(views.map((view) => [view.providerModelId, view]))
  const index: ModelIndex = new Map()
  for (const entry of entries) {
    for (const provider of entry.providers) {
      const view = display.get(provider.providerModelId)
      index.set(provider.providerModelId, {
        providerModelId: provider.providerModelId,
        providerCode: provider.providerCode,
        providerName: provider.providerName,
        upstreamModelId: provider.upstreamModelId,
        modelFamily: entry.modelFamily,
        displayName: view?.displayName ?? null,
        enabled: provider.enabled,
        contextWindow: provider.contextWindow ?? view?.contextWindow ?? null
      })
    }
  }
  return index
}

export function contextLabelOf(contextWindow: number | null | undefined): string {
  const value = contextWindow ?? 128000
  if (value >= 1_000_000) return `${Math.round(value / 1_000_000)}M`
  if (value >= 1000) return `${Math.round(value / 1000)}K`
  return String(value)
}

export function legacyMetaOf(config: RouteConfig | null): RouteLegacyMeta {
  return ((config as StoredRouteConfig | null)?.legacy ?? {}) as RouteLegacyMeta
}

export function defaultGroupConfig(
  route: Pick<RouteModel, 'remark' | 'strategy'>,
  rows: RouteModelRowVo[]
): RouteGroupConfigVo {
  const strategy = route.strategy || 'FIXED'
  return {
    remark: route.remark ?? '',
    exposeMembers: false,
    modelListMode: 'group_only',
    patterns: [],
    members: rows.map((row) => ({
      id: row.modelCode,
      modelCode: row.modelCode,
      modelName: row.modelName,
      providerSummary: row.providerSummary,
      enabled: row.status === 'enabled',
      reasoningMode: '跟随路由组推理',
      contextLabel: row.contextLabel ?? '128K',
      note: '',
      passthrough: '任意账号'
    })),
    rules: [],
    intentModelCodes: [],
    strategy,
    strategyLabel: ROUTE_STRATEGY_LABELS[strategy] ?? strategy,
    rateLimitBehavior: '默认',
    memberFullBehavior: '换下一个成员',
    firstTokenTimeout: '默认',
    firstTokenTimeoutCustom: '',
    allBusyWait: '默认',
    maxConcurrent: '不限制',
    contextWindowMode: '最大模型的',
    contextWindowCustom: '',
    compressionThreshold: '默认',
    maxOutput: '默认',
    sessionStickiness: '自动',
    audit: false,
    gatewayKey: '任意网关密钥',
    privacy: '跟随各供应商',
    reasoningEffort: '按 Agent',
    intentPrompt: '',
    imageMode: '只告诉张数',
    intentConfidence: '40',
    tierMode: '成员共有',
    tierModeCustom: ''
  }
}

function buildRows(route: RouteModel, index: ModelIndex): RouteModelRowVo[] {
  const config = route.config as StoredRouteConfig | null
  const legacy = legacyMetaOf(route.config)
  const legacyModels = Array.isArray(legacy.groupConfig?.members) ? legacy.groupConfig.members : []
  const rows: RouteModelRowVo[] = []
  for (const [position, member] of (config?.members ?? []).entries()) {
    const meta = index.get(member.providerModelId)
    const legacyMember = (legacyModels.find((item) => item?.modelCode === (legacy.candidates?.[position]?.modelCode as string)) ??
      legacyModels[position]) as unknown as Record<string, unknown> | undefined
    const modelCode = meta ? `${meta.providerCode}~${meta.upstreamModelId}` : member.providerModelId
    const enabled = member.status !== 'DISABLED' && (meta?.enabled ?? true)
    const legacyWeight = typeof legacyMember?.weight === 'number' ? legacyMember.weight : undefined
    rows.push({
      providerModelId: member.providerModelId,
      modelCode,
      modelName: meta?.displayName ?? meta?.upstreamModelId ?? str(legacyMember?.modelName) ?? member.providerModelId,
      providerSummary: meta ? `${meta.providerName} · ${meta.upstreamModelId}` : (str(legacyMember?.providerSummary) ?? member.providerModelId),
      weight: member.weight ?? legacyWeight ?? 100,
      priority: member.priority !== undefined ? `P${member.priority}` : (str(legacyMember?.priority) || `P${position}`),
      costRate: null,
      billingRate: null,
      status: enabled ? 'enabled' : 'disabled',
      contextLabel: contextLabelOf(meta?.contextWindow)
    })
  }
  return rows
}

export function toRouteRecord(route: RouteModel, index: ModelIndex): RouteRecord {
  const rows = buildRows(route, index)
  const legacy = legacyMetaOf(route.config)
  const status = route.status === 'ENABLED' ? 'enabled' : route.status === 'DISABLED' ? 'disabled' : 'draft'
  const legacyType = legacy.type ?? (rows.length > 1 ? 'pool' : 'single')
  const type = ROUTE_TYPE_LABELS[legacyType] !== undefined ? legacyType : 'single'
  const strategy = legacy.groupConfig?.strategy ? String(legacy.groupConfig.strategy) : (route.strategy ?? 'FIXED')
  const strategyLabel =
    (legacy.groupConfig?.strategyLabel ? String(legacy.groupConfig.strategyLabel) : ROUTE_STRATEGY_LABELS[strategy]) ?? strategy
  const defaultConfig = defaultGroupConfig({ remark: route.remark, strategy }, rows)
  const groupConfig: RouteGroupConfigVo = {
    ...defaultConfig,
    ...(legacy.groupConfig ?? {}),
    members: Array.isArray(legacy.groupConfig?.members) && legacy.groupConfig.members.length > 0
      ? legacy.groupConfig.members
      : defaultConfig.members
  }
  groupConfig.strategy = strategy
  groupConfig.strategyLabel = strategyLabel
  const enabledModels = rows.filter((row) => row.status === 'enabled')
  const weightTotal = rows.reduce((sum, row) => sum + (row.weight || 0), 0)
  const tags = Array.isArray(legacy.tags) ? legacy.tags : []
  const protocol = route.protocol ?? ''
  const protocolLabel = protocol.includes('/') || protocol.includes('OpenAI') ? protocol : protocolLabelOf(protocol)
  return {
    id: route.routeId,
    code: route.code,
    name: route.name,
    remark: route.remark ?? '',
    groupConfig,
    type,
    typeLabel: ROUTE_TYPE_LABELS[type] ?? type,
    alias: route.alias,
    tags,
    tagsText: tags.join(' · '),
    description: legacy.description ?? route.remark ?? '',
    status,
    statusLabel: ROUTE_STATUS_LABELS[status] ?? status,
    path: route.path ?? '/v1/chat/completions',
    protocol: protocolLabel,
    operation: route.operation ?? 'chat.completions',
    strategy,
    strategyLabel,
    strategySummary: `${strategyLabel} (${strategy})`,
    stickySession: legacy.stickySession === true,
    healthFilter: legacy.healthFilter === true,
    models: rows,
    entrySummary: `${route.path ?? ''} · ${protocolLabel}`,
    policySummary: `${rows.length} 成员 · ${strategyLabel}`,
    enabledModelCount: enabledModels.length,
    weightTotal,
    createdAt: route.createdAt,
    updatedAt: route.updatedAt,
    shortDate: route.createdAt.slice(5, 10),
    operator: route.updatedBy,
    publishedBy: route.publishedBy ?? '',
    publishedRouteSpec: legacy.publishedRouteSpec ?? null,
    hasUnpublishedChanges: route.hasUnpublishedChanges
  }
}

function protocolLabelOf(protocol: string): string {
  switch (protocol) {
    case 'openai-chat':
      return 'OpenAI / Chat Completions'
    case 'openai-responses':
      return 'OpenAI / Responses'
    case 'anthropic-messages':
      return 'Anthropic / Messages'
    default:
      return protocol
  }
}

export function toRouteListResult(records: RouteRecord[], query: Record<string, unknown>): RouteListResult & { page: number; pageSize: number } {
  const status = typeof query.status === 'string' && query.status !== '' ? query.status : 'all'
  const type = typeof query.type === 'string' && query.type !== '' ? query.type : 'all'
  const tags = splitList(query.tags)
  const model = typeof query.model === 'string' ? query.model.trim() : ''
  const keyword = typeof query.keyword === 'string' ? query.keyword.trim() : ''
  const filtered = records.filter((item) => {
    if (status !== 'all' && item.status !== status) return false
    if (type !== 'all' && item.type !== type) return false
    if (tags.length > 0 && !tags.every((tag) => item.tags.includes(tag))) return false
    if (model !== '' && !item.models.some((candidate) => candidate.modelCode === model)) return false
    return (
      keyword === '' ||
      includesText(
        [item.name, item.code, item.alias, item.typeLabel, item.strategyLabel, ...item.models.flatMap((m) => [m.modelCode, m.modelName])],
        keyword
      )
    )
  })
  const page = Math.max(1, Math.floor(Number(query.page ?? query.pageNo) || 1))
  const pageSize = Math.min(200, Math.max(1, Math.floor(Number(query.pageSize) || 20)))
  const start = (page - 1) * pageSize
  const enabled = records.filter((item) => item.status === 'enabled').length
  const disabled = records.filter((item) => item.status === 'disabled').length
  const draft = records.filter((item) => item.status === 'draft').length
  const typeCounts = new Map<string, { enabled: number; total: number }>()
  for (const item of records) {
    const current = typeCounts.get(item.type) ?? { enabled: 0, total: 0 }
    current.total += 1
    if (item.status === 'enabled') current.enabled += 1
    typeCounts.set(item.type, current)
  }
  const tagCounts = new Map<string, number>()
  for (const item of records) for (const tag of item.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
  const typeFilters: ChipFilterItem[] = [
    { value: 'all', text: `全部 ${records.length}` },
    ...['single', 'pool', 'conditional'].map((value) => {
      const counts = typeCounts.get(value) ?? { enabled: 0, total: 0 }
      return { value, text: `${ROUTE_TYPE_LABELS[value] ?? value} ${counts.enabled}/${counts.total}` }
    })
  ]
  const tagFilters: ChipFilterItem[] = [
    { value: 'all', text: `全部 ${records.length}` },
    ...[...tagCounts.entries()].map(([value, count]) => ({ value, text: `${value} ${count}` }))
  ]
  return {
    items: filtered.slice(start, start + pageSize),
    total: filtered.length,
    page,
    pageSize,
    counts: {
      all: { enabled, total: records.length },
      status: { enabled, disabled, draft },
      types: Object.fromEntries(typeCounts),
      tags: Object.fromEntries(tagCounts)
    },
    filters: {
      status: [
        { value: 'all', text: `全部 ${enabled}/${records.length}` },
        { value: 'enabled', text: `已启用 ${enabled}` },
        { value: 'disabled', text: `已停用 ${disabled}` },
        { value: 'draft', text: `草稿 ${draft}` }
      ],
      type: typeFilters,
      tags: tagFilters
    }
  }
}

export function toRouteVersionVo(version: RouteVersionModel): RouteVersionVo {
  const status = version.status === 'PUBLISHED' ? 'published' : version.status === 'DRAFT' ? 'draft' : 'archived'
  return {
    version: `v${version.version}`,
    createdAt: version.publishedAt ?? version.createdAt,
    operator: version.createdBy,
    summary: version.changeSummary ?? '',
    status,
    snapshot: version.snapshot
  }
}

export interface RouteMemberResolution {
  members: RouteMember[]
  rows: RouteModelRowVo[]
  unresolved: string[]
}

export function resolveMemberCandidates(
  rawCandidates: Array<Record<string, unknown>>,
  index: ModelIndex
): RouteMemberResolution {
  const byCode = new Map<string, ModelMeta>()
  for (const meta of index.values()) {
    byCode.set(meta.providerModelId, meta)
    byCode.set(`${meta.providerCode}~${meta.upstreamModelId}`, meta)
  }
  const members: RouteMember[] = []
  const rows: RouteModelRowVo[] = []
  const unresolved: string[] = []
  for (const [position, candidate] of rawCandidates.entries()) {
    const rawId = String(candidate.providerModelId ?? candidate.modelCode ?? candidate.model ?? '').trim()
    const meta = byCode.get(rawId)
    if (meta === undefined && !rawId.startsWith('pmd_')) {
      unresolved.push(rawId)
      continue
    }
    const providerModelId = meta?.providerModelId ?? rawId
    const enabled = candidate.status !== 'disabled' && candidate.status !== 'OFFLINE' && candidate.enabled !== false
    const weight = Number(candidate.weight ?? 100)
    const priorityRaw = candidate.priority
    const priority = typeof priorityRaw === 'number'
      ? priorityRaw
      : Number(String(priorityRaw ?? position).replace(/^P/i, '')) || position
    members.push({
      providerModelId,
      memberRole: position === 0 ? 'PRIMARY' : 'BACKUP',
      weight: Number.isFinite(weight) ? weight : 100,
      priority,
      order: position + 1,
      status: enabled ? 'ENABLED' : 'DISABLED',
      override: null
    })
    rows.push({
      modelCode: meta ? `${meta.providerCode}~${meta.upstreamModelId}` : providerModelId,
      modelName: meta?.displayName ?? meta?.upstreamModelId ?? String(candidate.modelName ?? providerModelId),
      providerSummary: meta ? `${meta.providerName} · ${meta.upstreamModelId}` : String(candidate.providerSummary ?? ''),
      weight: Number.isFinite(weight) ? weight : 100,
      priority: `P${priority}`,
      costRate: null,
      billingRate: null,
      status: enabled ? 'enabled' : 'disabled'
    } as RouteModelRowVo & { contextLabel?: string })
  }
  return { members, rows, unresolved }
}

export function rulesFromLegacy(raw: unknown): RouteRuleVo[] {
  if (!Array.isArray(raw)) return []
  return raw.map((entry, index) => {
    const row = (entry ?? {}) as Record<string, unknown>
    const conditions = Array.isArray(row.conditions) ? row.conditions : []
    const targetCodes = Array.isArray(row.targetModelCodes)
      ? row.targetModelCodes.map(String)
      : typeof row.targetModelCode === 'string' && row.targetModelCode !== ''
        ? [row.targetModelCode]
        : []
    return {
      id: String(row.id ?? `rule-${index + 1}`),
      conditions: conditions.map((cond, condIndex) => {
        const record = (cond ?? {}) as Record<string, unknown>
        const type = String(record.type ?? 'intent')
        return {
          id: String(record.id ?? `cond-${index + 1}-${condIndex + 1}`),
          type,
          typeLabel: String(record.typeLabel ?? type),
          value: String(record.value ?? '')
        }
      }),
      targetModelCode: String(row.targetModelCode ?? targetCodes[0] ?? ''),
      targetModelCodes: targetCodes
    }
  })
}
