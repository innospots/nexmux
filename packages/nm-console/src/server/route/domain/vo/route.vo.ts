import type { ChipFilterItem, SelectOption } from '../../../shared/domain/vo/common.vo.js'

export interface RouteModelRowVo {
  modelCode: string
  modelName: string
  providerSummary: string
  weight: number
  priority: string
  costRate: number | null
  billingRate: number | null
  status: 'enabled' | 'disabled'
}

export interface RouteRecord {
  id: string
  code: string
  name: string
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
  path?: string
  protocol?: string
  strategyType?: string
  stickySession?: boolean
  healthFilter?: boolean
  tags?: string[]
  candidates?: Array<Record<string, unknown>>
}

export interface RouteCandidateOptionVo {
  items: SelectOption[]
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
