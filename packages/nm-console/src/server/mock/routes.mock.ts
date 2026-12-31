import type { ModelOptionsVo, RouteCreateRequest, RouteGroupConfigVo, RouteListResult, RouteMemberConfigVo, RouteModelRowVo, RouteRecord, RouteRuleVo, RouteSmartCreateResult, RouteTemplateListVo, RouteTemplateVo, RouteVersionVo } from '../route/domain/vo/route.vo.js'
import type { SelectOption } from '../shared/domain/vo/common.vo.js'
import { asRecord, paginate, requireString, splitList, str } from '../shared/query.js'
import { mockBusiness, mockConflict, mockNotFound } from './mock-helpers.js'
import { buildCandidateRows, routeTypeOf, toRouteListResult, toRouteRecord } from '../route/mapper/route.mapper.js'
import type { MockStore } from './store.js'

function parseFlag(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value
  if (value === 'on' || value === 'true' || value === '1') return true
  if (value === 'off' || value === 'false' || value === '0') return false
  return fallback
}

function nextVersion(store: MockStore, code: string, record: RouteRecord, summary: string, status: RouteVersionVo['status']): RouteVersionVo {
  const list = store.state.routeVersions[code] ?? []
  const version = `v${list.length + 1}`
  const entry: RouteVersionVo = {
    version,
    createdAt: store.now(),
    operator: 'admin',
    summary,
    status,
    snapshot: {
      alias: record.alias,
      path: record.path,
      protocol: record.protocol,
      strategy: record.strategy,
      models: record.models,
      stickySession: record.stickySession,
      healthFilter: record.healthFilter
    }
  }
  store.state.routeVersions[code] = [...list, entry]
  return entry
}

export function listRoutes(store: MockStore, query: Record<string, unknown>): RouteListResult & { page: number; pageSize: number } {
  const result = toRouteListResult(store, query)
  const page = paginate(result.items, query, 20)
  return { ...result, items: page.items, page: page.page, pageSize: page.pageSize }
}

export function getRoute(store: MockStore, code: string): RouteRecord {
  const record = store.state.routes.find((item) => item.code === code || item.id === code)
  if (!record) mockNotFound(`Route ${code}`)
  return { ...toRouteRecord(record), groupConfig: getRouteGroupConfig(record) }
}

export function listModelOptions(store: MockStore): ModelOptionsVo {
  const items: SelectOption[] = store.state.models.map((model) => ({
    value: model.code,
    label: `${model.name}（${model.code}）`
  }))
  return { items }
}


const STRATEGY_LABELS: Record<string, string> = {
  quota_first: '额度优先',
  sequential: '按顺序',
  use_then_switch: '用完再换',
  use_until_expire: '到期前逐个用完',
  round_robin: '轮流',
  least_used: '用量少的优先',
  expire_first: '到期前用完',
  free_first: '免费优先',
  speed_first: '速度优先',
  cheapest_first: '最便宜优先',
  free_expire_first: '免费额度先到期先用',
  free_then_cheapest: '先免费，再最便宜',
  small_context_first: '小上下文优先',
  weighted: '按权重',
  manual: '手动',
  FIXED: '固定',
  WEIGHTED: '按权重',
  ROUND_ROBIN: '轮流',
  PRIORITY: '按顺序',
  HASH: '哈希',
  RANDOM: '随机'
}

const RULE_CONDITION_LABELS: Record<string, string> = {
  intent: '意图是',
  message_content: '消息内容',
  system_prompt: '系统提示词内容',
  last_user_message: '最后一条用户消息',
  conversation_length: '对话长度',
  has_image: '带图片',
  reasoning_effort: '推理强度',
  compressed_context: '压缩上下文时',
  agent: 'Agent',
  subagent: '子代理',
  rejected: '被拒答过',
  project_folder: '项目文件夹',
  not_in_folder: '不在文件夹',
  time_slot: '时段'
}

function contextLabelOf(contextWindow: number): string {
  if (contextWindow >= 1_000_000) return `${Math.round(contextWindow / 1_000_000)}M`
  if (contextWindow >= 1000) return `${Math.round(contextWindow / 1000)}K`
  return String(contextWindow)
}

function normalizeGroupConfig(store: MockStore, raw: unknown, models: RouteModelRowVo[], remarkFallback = ''): RouteGroupConfigVo {
  const input = asRecord(raw)
  const rawMembers = (Array.isArray(input.members)
    ? input.members.map((item) => asRecord(item))
    : models.map((model) => ({
        modelCode: model.modelCode,
        modelName: model.modelName,
        providerSummary: model.providerSummary,
        enabled: model.status === 'enabled'
      }))) as Array<Record<string, unknown>>
  const members: RouteMemberConfigVo[] = rawMembers
    .map((row) => {
      const modelCode = str(row.modelCode)
      const model = store.state.models.find((item) => item.code === modelCode)
      return {
        id: str(row.id) || modelCode,
        modelCode,
        modelName: str(row.modelName) || model?.name || modelCode,
        providerSummary: str(row.providerSummary) || (model ? `${model.providerName} · ${model.primaryUpstreamId}` : ''),
        enabled: row.enabled !== false,
        reasoningMode: str(row.reasoningMode) || '跟随路由组推理',
        contextLabel: str(row.contextLabel) || (model ? contextLabelOf(model.contextWindow) : '128K'),
        note: str(row.note),
        passthrough: str(row.passthrough) || '任意账号'
      }
    })
    .filter((member) => member.modelCode !== '')

  const rawRules = Array.isArray(input.rules) ? input.rules : []
  const rules: RouteRuleVo[] = rawRules.map((entry, index) => {
    const row = asRecord(entry)
    const rawConds = Array.isArray(row.conditions) ? row.conditions : []
    const conditions = rawConds.map((cond, condIndex) => {
      const c = asRecord(cond)
      const type = str(c.type) || 'intent'
      return {
        id: str(c.id) || `cond-${index + 1}-${condIndex + 1}`,
        type,
        typeLabel: str(c.typeLabel) || RULE_CONDITION_LABELS[type] || type,
        value: str(c.value)
      }
    })
    const rawTargets = Array.isArray(row.targetModelCodes)
      ? row.targetModelCodes.map((item) => str(item)).filter(Boolean)
      : []
    const targetModelCodes = rawTargets.length > 0
      ? rawTargets
      : [str(row.targetModelCode) || members[0]?.modelCode || ''].filter(Boolean)
    return {
      id: str(row.id) || `rule-${index + 1}`,
      conditions,
      targetModelCode: targetModelCodes[0] ?? '',
      targetModelCodes
    }
  })

  const strategy = str(input.strategy) || 'quota_first'
  const strategyLabel = str(input.strategyLabel) || STRATEGY_LABELS[strategy] || strategy
  return {
    remark: str(input.remark) || remarkFallback,
    exposeMembers: input.exposeMembers === true,
    modelListMode: input.exposeMembers === true ? 'also_members' : 'group_only',
    patterns: splitList(input.patterns ?? ''),
    members,
    rules,
    intentModelCodes: Array.isArray(input.intentModelCodes)
      ? input.intentModelCodes.map((item) => str(item)).filter(Boolean)
      : [],
    strategy,
    strategyLabel,
    rateLimitBehavior: str(input.rateLimitBehavior) || '默认',
    memberFullBehavior: str(input.memberFullBehavior) || '换下一个成员',
    firstTokenTimeout: str(input.firstTokenTimeout) || '默认',
    firstTokenTimeoutCustom: str(input.firstTokenTimeoutCustom),
    allBusyWait: str(input.allBusyWait) || '默认',
    maxConcurrent: str(input.maxConcurrent) || '不限制',
    contextWindowMode: str(input.contextWindowMode) || '最大模型的',
    contextWindowCustom: str(input.contextWindowCustom),
    compressionThreshold: str(input.compressionThreshold) || '默认',
    maxOutput: str(input.maxOutput) || '默认',
    sessionStickiness: str(input.sessionStickiness) || '自动',
    audit: input.audit === true,
    gatewayKey: str(input.gatewayKey) || '任意网关密钥',
    privacy: str(input.privacy) || '跟随各供应商',
    reasoningEffort: str(input.reasoningEffort) || '按 Agent',
    intentPrompt: str(input.intentPrompt),
    imageMode: str(input.imageMode) || '只告诉张数',
    intentConfidence: str(input.intentConfidence) || '40',
    tierMode: str(input.tierMode) || '成员共有',
    tierModeCustom: str(input.tierModeCustom)
  }
}

function defaultGroupConfig(record: RouteRecord): RouteGroupConfigVo {
  return {
    remark: record.remark ?? record.description,
    exposeMembers: false,
    modelListMode: 'group_only',
    patterns: [],
    members: record.models.map((model) => ({
      id: model.modelCode,
      modelCode: model.modelCode,
      modelName: model.modelName,
      providerSummary: model.providerSummary,
      enabled: model.status === 'enabled',
      reasoningMode: '跟随路由组推理',
      contextLabel: '128K',
      note: '',
      passthrough: '任意账号'
    })),
    rules: [],
    intentModelCodes: [],
    strategy: record.strategy.toLowerCase(),
    strategyLabel: STRATEGY_LABELS[record.strategy] ?? record.strategy,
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

export function getRouteGroupConfig(record: RouteRecord): RouteGroupConfigVo {
  return record.groupConfig ?? defaultGroupConfig(record)
}

export function listRouteMemberOptions(store: MockStore): { items: Array<Record<string, unknown>> } {
  return {
    items: store.state.models.map((model) => ({
      code: model.code,
      name: model.name,
      providerName: model.providerName,
      providerCode: model.providerCode,
      providerIcon: model.providerIcon,
      contextLabel: contextLabelOf(model.contextWindow),
      status: model.status
    }))
  }
}

export function createRoute(store: MockStore, rawBody: unknown): RouteRecord {
  store.assertOpen()
  const body = asRecord(rawBody) as RouteCreateRequest & { name?: string; strategy?: string; healthFilter?: unknown; stickySession?: unknown }
  const routeCode = str(body.routeCode) || requireString(asRecord(rawBody), 'code')
  const name = str(body.displayName) || requireString(asRecord(rawBody), 'name')
  if (store.state.routes.some((item) => item.code === routeCode)) mockConflict('routeCode')
  const alias = str(body.alias)
  if (alias !== '' && store.state.routes.some((item) => item.alias === alias && item.alias !== '')) mockConflict('alias')
  const rawBodyRecord = asRecord(rawBody)
  const rawGroup = asRecord(body.groupConfig)
  const models = buildCandidateRows(
    store,
    body.candidates ?? (Array.isArray(rawGroup.members)
      ? rawGroup.members.map((member) => {
          const row = asRecord(member)
          return { modelCode: row.modelCode, status: row.enabled === false ? 'disabled' : 'enabled' }
        })
      : [])
  )
  const groupConfig = normalizeGroupConfig(store, rawGroup, models, str(body.remark) || str(body.description))
  // sync row status/count with member enabled flags
  for (const member of groupConfig.members) {
    const row = models.find((item) => item.modelCode === member.modelCode)
    if (row !== undefined) row.status = member.enabled ? 'enabled' : 'disabled'
  }
  const type = routeTypeOf(models)
  const now = store.now()
  const strategy = str(body.strategyType) || groupConfig.strategy || 'FIXED'
  const tags = Array.isArray(body.tags) ? body.tags.map(String) : splitList(body.tags ?? '')
  const record: RouteRecord = {
    id: store.nextId('rt'),
    code: routeCode,
    name,
    type: type.type,
    typeLabel: type.typeLabel,
    alias: alias || routeCode,
    remark: groupConfig.remark,
    groupConfig,
    tags,
    tagsText: tags.join(' · '),
    description: groupConfig.remark || str(body.description),
    status: 'draft',
    statusLabel: '草稿',
    path: str(body.path) || '/v1/chat/completions',
    protocol: str(body.protocol) || 'OpenAI / Chat Completions',
    operation: str(asRecord(rawBody).operation) || 'chat.completions',
    strategy,
    strategyLabel: strategy,
    strategySummary: strategy,
    stickySession: parseFlag(body.stickySession, false),
    healthFilter: parseFlag(body.healthFilter, true),
    models,
    entrySummary: '',
    policySummary: '',
    enabledModelCount: 0,
    weightTotal: 0,
    createdAt: now,
    updatedAt: now,
    shortDate: now.slice(5, 10),
    operator: 'admin',
    publishedBy: '',
    publishedRouteSpec: null,
    hasUnpublishedChanges: true
  }
  const view = toRouteRecord(record)
  store.state.routes.push(view)
  nextVersion(store, routeCode, view, '创建草稿', 'draft')
  return view
}

export function updateRoute(store: MockStore, code: string, rawBody: unknown): RouteRecord {
  store.assertOpen()
  const record = store.state.routes.find((item) => item.code === code || item.id === code)
  if (!record) mockNotFound(`Route ${code}`)
  const body = asRecord(rawBody)
  if (body.name !== undefined && str(body.name) !== '') record.name = str(body.name)
  if (body.alias !== undefined) record.alias = str(body.alias)
  if (body.remark !== undefined) record.remark = str(body.remark)
  if (body.description !== undefined) record.description = str(body.description)
  if (body.path !== undefined && str(body.path) !== '') record.path = str(body.path)
  if (body.protocol !== undefined && str(body.protocol) !== '') record.protocol = str(body.protocol)
  if (body.operation !== undefined) record.operation = str(body.operation)
  if (body.tags !== undefined) {
    const tags = Array.isArray(body.tags) ? body.tags.map(String) : splitList(body.tags)
    record.tags = tags
    record.tagsText = tags.join(' · ')
  }
  const strategy = str(body.strategyType) || str(body.strategy)
  if (strategy !== '') record.strategy = strategy
  if (body.stickySession !== undefined) record.stickySession = parseFlag(body.stickySession, record.stickySession)
  if (body.healthFilter !== undefined) record.healthFilter = parseFlag(body.healthFilter, record.healthFilter)
  if (body.candidates !== undefined) {
    record.models = buildCandidateRows(store, body.candidates)
    const type = routeTypeOf(record.models)
    record.type = type.type
    record.typeLabel = type.typeLabel
  }
  if (body.groupConfig !== undefined) {
    const merged = { ...getRouteGroupConfig(record), ...asRecord(body.groupConfig) }
    const groupConfig = normalizeGroupConfig(store, merged, record.models, str(body.remark) ?? record.remark ?? record.description)
    for (const member of groupConfig.members) {
      const row = record.models.find((item) => item.modelCode === member.modelCode)
      if (row !== undefined) row.status = member.enabled ? 'enabled' : 'disabled'
    }
    record.groupConfig = groupConfig
    record.remark = groupConfig.remark
    record.description = groupConfig.remark
    record.strategy = groupConfig.strategy
  }
  record.hasUnpublishedChanges = true
  record.updatedAt = store.now()
  const view = toRouteRecord(record)
  store.state.routes = store.state.routes.map((item) => (item.id === view.id ? view : item))
  nextVersion(store, code, view, '保存草稿', 'draft')
  return view
}

export function publishRoute(store: MockStore, code: string): RouteRecord {
  store.assertOpen()
  const record = store.state.routes.find((item) => item.code === code || item.id === code)
  if (!record) mockNotFound(`Route ${code}`)
  if (!record.models.some((model) => model.status === 'enabled')) {
    mockBusiness('Cannot publish a route without enabled candidate models')
  }
  record.status = 'enabled'
  record.publishedBy = 'admin'
  record.publishedRouteSpec = {
    alias: record.alias,
    ingress: record.path,
    strategyType: record.strategy,
    models: record.models
  }
  record.hasUnpublishedChanges = false
  record.updatedAt = store.now()
  const view = toRouteRecord(record)
  store.state.routes = store.state.routes.map((item) => (item.id === view.id ? view : item))
  nextVersion(store, code, view, '发布路由', 'published')
  return view
}

export function setRouteStatus(store: MockStore, code: string, enabled: boolean): RouteRecord {
  store.assertOpen()
  const record = store.state.routes.find((item) => item.code === code || item.id === code)
  if (!record) mockNotFound(`Route ${code}`)
  if (record.status === 'draft') mockBusiness('Draft route must be published before enable/disable')
  record.status = enabled ? 'enabled' : 'disabled'
  record.updatedAt = store.now()
  const view = toRouteRecord(record)
  store.state.routes = store.state.routes.map((item) => (item.id === view.id ? view : item))
  return view
}

export function deleteRoute(store: MockStore, code: string): { ok: true } {
  store.assertOpen()
  const index = store.state.routes.findIndex((item) => item.code === code || item.id === code)
  if (index < 0) mockNotFound(`Route ${code}`)
  store.state.routes.splice(index, 1)
  delete store.state.routeVersions[code]
  return { ok: true }
}

export function listRouteVersions(store: MockStore, code: string): { items: RouteVersionVo[]; total: number } {
  const record = store.state.routes.find((item) => item.code === code || item.id === code)
  if (!record) mockNotFound(`Route ${code}`)
  const items = store.state.routeVersions[code] ?? []
  return { items, total: items.length }
}

export function rollbackRoute(store: MockStore, code: string): RouteRecord {
  store.assertOpen()
  const record = store.state.routes.find((item) => item.code === code || item.id === code)
  if (!record) mockNotFound(`Route ${code}`)
  record.status = 'enabled'
  record.hasUnpublishedChanges = false
  record.updatedAt = store.now()
  const view = toRouteRecord(record)
  store.state.routes = store.state.routes.map((item) => (item.id === view.id ? view : item))
  nextVersion(store, code, view, '回滚', 'published')
  return view
}

export function simulateRoute(store: MockStore, code: string): {
  requestId: string
  reply: string
  tokensIn: number
  tokensOut: number
  ttftMs: number
  latencyMs: number
  status: number
  routeCode: string
  modelCode: string
} {
  store.assertOpen()
  const record = store.state.routes.find((item) => item.code === code || item.id === code)
  if (!record) mockNotFound(`Route ${code}`)
  const candidate = record.models.find((model) => model.status === 'enabled') ?? record.models[0]
  if (!candidate) mockBusiness('Route has no candidate model to simulate')
  const model = store.state.models.find((item) => item.code === candidate.modelCode)
  const reply = `路由 ${record.name} 模拟调用成功：命中模型 ${candidate.modelName}（Mock）`
  return {
    requestId: store.nextId('dbg'),
    reply,
    tokensIn: 12,
    tokensOut: Math.ceil(reply.length / 4),
    ttftMs: 120,
    latencyMs: 268,
    status: 200,
    routeCode: record.code,
    modelCode: model?.code ?? candidate.modelCode
  }
}

const ROUTE_TEMPLATES: RouteTemplateVo[] = [
  {
    id: 'general-chat',
    name: '通用对话',
    description: '单模型处理通用问答，配置简洁，开箱即用。',
    badge: '推荐',
    strategy: 'quota_first',
    strategyLabel: '额度优先',
    defaultName: '通用对话路由',
    defaultAlias: 'general-chat-new',
    remark: '适合通用问答与日常对话场景。',
    memberModelCodes: ['openai~o4-mini'],
    exposeMembers: false,
    tags: ['general']
  },
  {
    id: 'resilient-pool',
    name: '多模型容灾',
    description: '多成员按顺序自动切换，主模型不可用时无缝降级。',
    badge: '高可用',
    strategy: 'sequential',
    strategyLabel: '按顺序',
    defaultName: '多模型容灾路由',
    defaultAlias: 'resilient-chat',
    remark: '多模型顺序兜底，遇到失败或限流自动切换到下一个成员。',
    memberModelCodes: ['openai~gpt-4o', 'anthropic~claude-sonnet-4', 'deepseek~deepseek-r1'],
    exposeMembers: false,
    tags: ['resilient', 'pool']
  },
  {
    id: 'cost-first',
    name: '成本优先',
    description: '优先选择成本最低的模型，适合批量与成本敏感场景。',
    badge: '省钱',
    strategy: 'cheapest_first',
    strategyLabel: '最便宜优先',
    defaultName: '成本优先路由',
    defaultAlias: 'cost-first-chat',
    remark: '优先路由到单价更低的模型，控制整体调用成本。',
    memberModelCodes: ['deepseek~deepseek-v3', 'deepseek~deepseek-r1', 'openai~o4-mini'],
    exposeMembers: false,
    tags: ['cost']
  },
  {
    id: 'coding-assistant',
    name: '代码助手',
    description: '针对代码生成与审查优化，按意图把编程问题交给长上下文模型。',
    badge: '开发',
    strategy: 'quota_first',
    strategyLabel: '额度优先',
    defaultName: '代码助手路由',
    defaultAlias: 'coding-assistant',
    remark: '代码生成、调试、审查场景，优先使用 Claude Sonnet 4。',
    memberModelCodes: ['anthropic~claude-sonnet-4', 'deepseek~deepseek-r1', 'openai~o4-mini'],
    exposeMembers: true,
    tags: ['coding'],
    rules: [
      {
        conditions: [{ type: 'intent', value: '代码、编程、调试、代码审查' }],
        targetModelCodes: ['anthropic~claude-sonnet-4']
      }
    ],
    intentModelCodes: ['openai~o4-mini']
  },
  {
    id: 'multimodal-vision',
    name: '多模态识别',
    description: '带图片的请求自动交给多模态模型，图像信息附带缩略图传递。',
    badge: '视觉',
    strategy: 'speed_first',
    strategyLabel: '速度优先',
    defaultName: '多模态识别路由',
    defaultAlias: 'multimodal-vision',
    remark: '支持图片输入，带图片的请求自动路由到 gpt-4o。',
    memberModelCodes: ['openai~gpt-4o', 'anthropic~claude-sonnet-4', 'openai~o4-mini'],
    exposeMembers: false,
    tags: ['vision', 'multimodal'],
    imageMode: '附一张小图',
    rules: [
      {
        conditions: [{ type: 'has_image', value: '是' }],
        targetModelCodes: ['openai~gpt-4o']
      }
    ],
    intentModelCodes: ['openai~o4-mini']
  },
  {
    id: 'fast-chat',
    name: '低延迟问答',
    description: '优先选择近期响应最快的成员，适合实时对话与交互场景。',
    badge: '低延迟',
    strategy: 'speed_first',
    strategyLabel: '速度优先',
    defaultName: '低延迟问答路由',
    defaultAlias: 'fast-chat',
    remark: '优先使用响应速度最快的成员，降低首字延迟。',
    memberModelCodes: ['openai~o4-mini', 'openai~gpt-4o', 'deepseek~deepseek-v3'],
    exposeMembers: false,
    tags: ['fast']
  }
]

export function listRouteTemplates(): RouteTemplateListVo {
  return { items: ROUTE_TEMPLATES }
}

const SMART_MODEL_TOKENS: Array<{ code: string; tokens: string[] }> = [
  { code: 'openai~o4-mini', tokens: ['o4-mini', 'o4 mini', 'o4mini'] },
  { code: 'openai~gpt-4o', tokens: ['gpt-4o', 'gpt4o', 'gpt 4o'] },
  {
    code: 'anthropic~claude-sonnet-4',
    tokens: ['claude sonnet 4', 'claude-sonnet-4', 'claude sonnet', 'claude', 'sonnet 4']
  },
  { code: 'deepseek~deepseek-r1', tokens: ['deepseek r1', 'deepseek-r1', 'deepseek-reasoner', 'r1'] },
  { code: 'deepseek~deepseek-v3', tokens: ['deepseek v3', 'deepseek-v3', 'deepseek-chat', 'v3'] }
]

function uniqueRouteCode(store: MockStore, base: string): string {
  const used = new Set(store.state.routes.flatMap((route) => [route.code, route.alias]))
  let code = base
  let suffix = 2
  while (used.has(code) || code === '') {
    code = `${base}-${suffix}`
    suffix += 1
  }
  return code
}

function smartRouteName(prompt: string, flags: { coding: boolean; image: boolean; support: boolean; cheap: boolean; fast: boolean }): string {
  const explicit = prompt.match(/(?:命名为|名称为|名字叫|路由名称(?:为|是)?|叫做)\s*[“"'「『]?([^\s，。,.；;”"'」』]{2,24})/)
  if (explicit?.[1]) return explicit[1]
  if (flags.support) return '智能客服路由'
  if (flags.coding) return '代码助手路由'
  if (flags.image) return '多模态识别路由'
  if (flags.cheap) return '成本优先路由'
  if (flags.fast) return '低延迟问答路由'
  return '智能创建路由'
}

/**
 * Create a route draft from a natural-language prompt.
 * Deterministic local intent/entity extraction keeps the prototype fully mock-driven.
 */
export function smartCreateRoute(store: MockStore, rawBody: unknown): RouteSmartCreateResult {
  store.assertOpen()
  const input = asRecord(rawBody)
  const prompt = str(input.prompt).trim()
  if (prompt === '') mockBusiness('请先描述要创建的路由需求')
  const enabledLlms = store.state.models.filter((model) => model.status === 'enabled' && model.type === 'LLM')
  const requestedModelCode = str(input.modelCode).trim()
  const autoSelect = requestedModelCode === '' || requestedModelCode === 'auto'
  const generatorModel = autoSelect
    ? enabledLlms.find((model) => model.code === 'openai~o4-mini') ?? enabledLlms[0]
    : enabledLlms.find((model) => model.code === requestedModelCode)
  if (generatorModel === undefined) {
    mockBusiness(autoSelect ? '当前没有可用于生成的模型' : `所选生成模型不可用：${requestedModelCode}`)
  }
  const lower = prompt.toLowerCase()
  const flags = {
    coding: /(代码|编程|开发|debug|审查|code|coding|programming)/i.test(prompt),
    image: /(图片|图像|多模态|视觉|image|vision|multimodal)/i.test(prompt),
    support: /(客服|售后|工单|support|customer)/i.test(prompt),
    cheap: /(便宜|成本|省钱|最低成本|低成本|cheap|cost)/i.test(prompt),
    fast: /(最快|速度|低延迟|实时|响应快|fast|latency|realtime)/i.test(prompt),
    reasoning: /(推理|思考|难题|数学|复杂|reasoning|math)/i.test(prompt),
    roundRobin: /(轮流|轮询|均衡|分摊|分流|负载|round robin|balance)/i.test(prompt),
    weighted: /(权重|加权|比例|weighted)/i.test(prompt),
    failover: /(顺序|主备|降级|容灾|高可用|失败.*切换|备用|fallback|failover)/i.test(prompt),
    free: /(免费|free)/i.test(prompt),
    quota: /(额度|余额|用量少|quota)/i.test(prompt),
    exposeMembers: /(列出成员|展示成员|暴露成员|对外.*成员)/i.test(prompt)
  }

  let strategy = 'quota_first'
  let strategyLabel = '额度优先'
  if (flags.roundRobin) {
    strategy = 'round_robin'
    strategyLabel = '轮流'
  } else if (flags.weighted) {
    strategy = 'weighted'
    strategyLabel = '按权重'
  } else if (flags.cheap) {
    strategy = 'cheapest_first'
    strategyLabel = '最便宜优先'
  } else if (flags.free) {
    strategy = 'free_first'
    strategyLabel = '免费优先'
  } else if (flags.fast) {
    strategy = 'speed_first'
    strategyLabel = '速度优先'
  } else if (flags.failover) {
    strategy = 'sequential'
    strategyLabel = '按顺序'
  }

  const enabledCodes = new Set(enabledLlms.map((model) => model.code))
  const matched: Array<{ code: string; index: number; order: number }> = []
  for (const [order, entry] of SMART_MODEL_TOKENS.entries()) {
    if (!enabledCodes.has(entry.code)) continue
    let earliest = -1
    for (const token of entry.tokens) {
      const index = lower.indexOf(token)
      if (index >= 0 && (earliest < 0 || index < earliest)) earliest = index
    }
    if (earliest >= 0) matched.push({ code: entry.code, index: earliest, order })
  }
  if (lower.includes('deepseek') && !matched.some((entry) => entry.code.startsWith('deepseek~'))) {
    if (enabledCodes.has('deepseek~deepseek-r1')) matched.push({ code: 'deepseek~deepseek-r1', index: lower.indexOf('deepseek'), order: 90 })
  }
  matched.sort((a, b) => a.index - b.index || a.order - b.order)
  let memberCodes = [...new Set(matched.map((entry) => entry.code))]
  if (memberCodes.length === 0) {
    if (flags.coding) memberCodes = ['anthropic~claude-sonnet-4', 'deepseek~deepseek-r1', 'openai~o4-mini']
    else if (flags.image) memberCodes = ['openai~gpt-4o', 'anthropic~claude-sonnet-4', 'openai~o4-mini']
    else if (flags.cheap) memberCodes = ['deepseek~deepseek-v3', 'deepseek~deepseek-r1', 'openai~o4-mini']
    else if (flags.fast) memberCodes = ['openai~o4-mini', 'openai~gpt-4o', 'deepseek~deepseek-v3']
    else memberCodes = ['openai~o4-mini', 'openai~gpt-4o', 'anthropic~claude-sonnet-4']
  }
  if (flags.image && enabledCodes.has('openai~gpt-4o') && !memberCodes.includes('openai~gpt-4o')) {
    memberCodes = ['openai~gpt-4o', ...memberCodes]
  }
  if (flags.coding && enabledCodes.has('anthropic~claude-sonnet-4') && !memberCodes.includes('anthropic~claude-sonnet-4')) {
    memberCodes = ['anthropic~claude-sonnet-4', ...memberCodes]
  }
  memberCodes = memberCodes.filter((code) => enabledCodes.has(code))
  if (memberCodes.length === 0) memberCodes = enabledLlms.slice(0, 1).map((model) => model.code)

  const rules: Array<{ conditions: Array<{ id: string; type: string; typeLabel: string; value: string }>; targetModelCode: string; targetModelCodes: string[] }> = []
  const pushRule = (type: string, typeLabel: string, value: string, targetCode: string): void => {
    if (!memberCodes.includes(targetCode) || memberCodes.length <= 1) return
    if (rules.some((rule) => rule.conditions[0]?.type === type && rule.targetModelCodes[0] === targetCode)) return
    rules.push({
      conditions: [{ id: `cond-smart-${rules.length + 1}`, type, typeLabel, value }],
      targetModelCode: targetCode,
      targetModelCodes: [targetCode]
    })
  }
  if (flags.coding && memberCodes.includes('anthropic~claude-sonnet-4')) {
    pushRule('intent', '意图是', '代码、编程、调试、代码审查', 'anthropic~claude-sonnet-4')
  }
  if (flags.image) {
    const imageTarget = memberCodes.includes('openai~gpt-4o') ? 'openai~gpt-4o' : memberCodes[0]!
    pushRule('has_image', '带图片', '是', imageTarget)
  }
  if (flags.reasoning && !flags.coding && memberCodes.includes('deepseek~deepseek-r1')) {
    pushRule('intent', '意图是', '复杂推理、数学、逻辑难题', 'deepseek~deepseek-r1')
  }

  const name = smartRouteName(prompt, flags)
  const aliasBase = flags.support
    ? 'support-route'
    : flags.coding
      ? 'coding-route'
      : flags.image
        ? 'vision-route'
        : flags.cheap
          ? 'cost-route'
          : flags.fast
            ? 'fast-route'
            : 'smart-route'
  const routeCode = uniqueRouteCode(store, aliasBase)
  const intentTarget =
    memberCodes.find((code) => code === 'openai~o4-mini') ?? memberCodes.find((code) => code !== rules[0]?.targetModelCode) ?? memberCodes[0]!
  const members = memberCodes.map((code) => {
    const model = store.state.models.find((item) => item.code === code)
    return {
      modelCode: code,
      modelName: model?.name ?? code,
      providerSummary: model ? `${model.providerName} · ${model.primaryUpstreamId}` : '',
      enabled: true
    }
  })
  const tags = ['ai-created', flags.coding ? 'coding' : flags.image ? 'vision' : flags.support ? 'support' : flags.cheap ? 'cost' : flags.fast ? 'fast' : 'general']
  const groupConfig: Record<string, unknown> = {
    remark: prompt,
    exposeMembers: flags.exposeMembers,
    members,
    rules,
    intentModelCodes: rules.length > 0 && memberCodes.length > 1 ? [intentTarget] : [],
    strategy,
    strategyLabel,
    imageMode: flags.image ? '附一张小图' : '只告诉张数'
  }
  if (/(整个会话|始终保持|会话保持|粘性)/.test(prompt)) groupConfig.sessionStickiness = '整个会话'
  if (/(审查日志|记录路由|审计|audit)/i.test(prompt)) groupConfig.audit = true
  const route = createRoute(store, {
    routeCode,
    code: routeCode,
    alias: routeCode,
    name,
    displayName: name,
    remark: prompt,
    description: prompt,
    strategyType: strategy,
    tags,
    candidates: memberCodes.map((code, index) => ({
      modelCode: code,
      status: 'enabled',
      weight: Math.max(1, Math.round(100 / memberCodes.length)),
      priority: `P${Math.min(index, 9)}`
    })),
    groupConfig
  })
  const summary = `已由 ${generatorModel.providerName} · ${generatorModel.name} 生成草稿「${name}」：${memberCodes.length} 个成员 · ${strategyLabel}${rules.length > 0 ? ` · ${rules.length} 条分发规则` : ''}`
  return {
    route,
    summary,
    generator: {
      modelCode: generatorModel.code,
      modelName: generatorModel.name,
      providerName: generatorModel.providerName,
      auto: autoSelect
    },
    interpretation: {
      name,
      strategyLabel,
      memberCount: memberCodes.length,
      ruleCount: rules.length
    }
  }
}
