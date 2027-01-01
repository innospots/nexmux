import type { ChipFilterItem, SelectOption } from '../../../shared/domain/vo/common.vo.js'

export interface RouteModelRowVo {
  modelCode: string
  modelName: string
  providerSummary: string
  contextLabel?: string
  providerModelId?: string
  weight: number
  priority: string
  costRate: number | null
  billingRate: number | null
  status: 'enabled' | 'disabled'
}

export interface RouteMemberConfigVo {
  id: string
  modelCode: string
  modelName: string
  providerSummary: string
  enabled: boolean
  reasoningMode: string
  contextLabel: string
  note: string
  passthrough: string
}

export interface RouteRuleConditionVo {
  id: string
  type: string
  typeLabel: string
  value: string
}

export interface RouteRuleVo {
  id: string
  conditions: RouteRuleConditionVo[]
  targetModelCode: string
  targetModelCodes: string[]
}

export interface RouteGroupConfigVo {
  remark: string
  exposeMembers: boolean
  modelListMode: 'also_members' | 'group_only'
  patterns: string[]
  members: RouteMemberConfigVo[]
  rules: RouteRuleVo[]
  /** Models used for intent classification when rules are present and multiple members exist. */
  intentModelCodes: string[]
  strategy: string
  strategyLabel: string
  rateLimitBehavior: string
  memberFullBehavior: string
  firstTokenTimeout: string
  firstTokenTimeoutCustom: string
  allBusyWait: string
  maxConcurrent: string
  contextWindowMode: string
  contextWindowCustom: string
  compressionThreshold: string
  maxOutput: string
  sessionStickiness: string
  audit: boolean
  gatewayKey: string
  privacy: string
  reasoningEffort: string
  intentPrompt: string
  imageMode: string
  intentConfidence: string
  tierMode: string
  tierModeCustom: string
}

export interface RouteRecord {
  id: string
  code: string
  name: string
  remark?: string
  groupConfig?: RouteGroupConfigVo
  type: string
  typeLabel: string
  alias: string
  tags: string[]
  tagsText: string
  description: string
  status: 'enabled' | 'disabled' | 'draft'
  statusLabel: string
  path: string
  protocol: string
  operation: string
  strategy: string
  strategyLabel: string
  strategySummary: string
  stickySession: boolean
  healthFilter: boolean
  models: RouteModelRowVo[]
  entrySummary: string
  policySummary: string
  enabledModelCount: number
  weightTotal: number
  createdAt: string
  updatedAt: string
  shortDate: string
  operator: string
  publishedBy?: string
  publishedRouteSpec?: Record<string, unknown> | null
  hasUnpublishedChanges?: boolean
}

export interface RouteListResult {
  items: RouteRecord[]
  total: number
  counts: {
    all: { enabled: number; total: number }
    status: Record<string, number>
    types: Record<string, { enabled: number; total: number }>
    tags: Record<string, number>
  }
  filters: {
    status: ChipFilterItem[]
    type: ChipFilterItem[]
    tags: ChipFilterItem[]
  }
}

export interface RouteVersionVo {
  version: string
  createdAt: string
  operator: string
  summary: string
  status: 'published' | 'draft' | 'archived'
  snapshot: Record<string, unknown>
}

export interface RouteCreateRequest {
  routeCode?: string
  alias?: string
  displayName?: string
  description?: string
  remark?: string
  path?: string
  protocol?: string
  strategyType?: string
  stickySession?: boolean
  healthFilter?: boolean
  tags?: string[]
  candidates?: Array<Record<string, unknown>>
  groupConfig?: Record<string, unknown>
}

export interface RouteCandidateOptionVo {
  items: SelectOption[]
}

export interface RouteTemplateRuleVo {
  conditions: Array<{ type: string; value: string }>
  targetModelCodes: string[]
}

export interface RouteTemplateVo {
  id: string
  name: string
  description: string
  badge: string
  strategy: string
  strategyLabel: string
  defaultName: string
  defaultAlias: string
  remark: string
  memberModelCodes: string[]
  exposeMembers: boolean
  tags: string[]
  imageMode?: string
  rules?: RouteTemplateRuleVo[]
  intentModelCodes?: string[]
}

export interface RouteTemplateListVo {
  items: RouteTemplateVo[]
}

export interface RouteSmartCreateRequest {
  prompt: string
  modelCode?: string
}

export interface RouteSmartCreateResult {
  route: RouteRecord
  summary: string
  generator: {
    modelCode: string
    modelName: string
    providerName: string
    auto: boolean
  }
  interpretation: {
    name: string
    strategyLabel: string
    memberCount: number
    ruleCount: number
  }
}

export interface ModelOptionsVo {
  items: SelectOption[]
}

export interface DebugInvokeResultVo {
  requestId: string
  httpStatus: number
  body: string
  latencyMs: number
  reply?: string
  tokensIn?: number
  tokensOut?: number
  ttftMs?: number
  status?: number
}
