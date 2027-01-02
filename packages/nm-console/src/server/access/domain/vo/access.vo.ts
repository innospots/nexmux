import type { ChipFilterItem } from '../../../shared/domain/vo/common.vo.js'

export interface AuthRouteRowVo {
  routeId?: string
  code: string
  name: string
  alias: string
  typeLabel: string
  path: string
}

export interface QuotaRowVo {
  name: string
  quotaType: string
  quotaTypeLabel?: string
  metric: string
  metricLabel?: string
  limit: number
  limitText?: string
  mode: string
  modeLabel?: string
  cycleUnit: string | null
  cycleValue: number | null
  cycleLabel: string | null
  status: string
  usageUsed?: number | null
  usagePercent?: number | null
  nextResetAt?: string | null
}

export interface RateLimitRowVo {
  name: string
  limitType: string
  limitTypeLabel?: string
  limit: number
  limitText?: string
  burst: number | null
  scopeAll: boolean
  scopeRoutes: string[]
  scopeLabel?: string
  status: string
}

export interface ClientAppKeyVo {
  id: string
  name: string
  status: 'active' | 'disabled'
  statusLabel: string
  version: number
  createdAt: string
  lastRotatedAt: string
  isDefault?: boolean
}

export interface ClientBillingPolicyVo {
  sellPriceBookCode: string
  billingMultiplier: string
}

export interface ClientRecord {
  id: string
  code: string
  name: string
  description?: string
  tags: string[]
  tagsText: string
  status: 'enabled' | 'disabled' | 'expired'
  statusLabel: string
  expiresAt: string
  appKeyId: string
  appKeyVersion?: number
  appKeys?: ClientAppKeyVo[]
  secretLastRotatedAt: string
  templateCode: string
  templateName: string
  authRoutes: AuthRouteRowVo[]
  quotas: QuotaRowVo[]
  rateLimits: RateLimitRowVo[]
  routeCount: number
  quotaSummary: string
  rateLimitSummary: string
  appKeySummary: string
  createdAt: string
  updatedAt: string
  operator: string
  sourceTemplateId?: string
  sourceTemplateCode?: string
  quotaSpec?: string
  rateLimitSpec?: string
  customerName?: string
  gatewayTypeLabel?: string
  routeGroupCode?: string
  routeGroupName?: string
  entryUrl?: string
  externalProtocol?: string
  externalProtocols?: string[]
  externalProtocolLabels?: string[]
  externalProtocolsText?: string
  externalPath?: string
  allowModelList?: boolean
  billingPolicy?: ClientBillingPolicyVo
}

export interface ClientListResult {
  items: ClientRecord[]
  total: number
  counts: {
    all: { enabled: number; total: number }
    status: Record<string, number>
    tags: Record<string, number>
  }
  filters: {
    tags: ChipFilterItem[]
  }
}

export interface ClientTemplateRecord {
  id: string
  code: string
  name: string
  status: 'enabled' | 'disabled'
  statusLabel: string
  validityType: 'days' | 'fixed' | 'never'
  validityDays: number | null
  validityFixedDate: string | null
  validityLabel: string
  authRoutes: AuthRouteRowVo[]
  quotas: QuotaRowVo[]
  rateLimits: RateLimitRowVo[]
  createdClientCount: number
  routeCount: number
  quotaSummary: string
  rateLimitSummary: string
  policySummary: string
  tags: string[]
  tagsText: string
  description: string
  targetCustomerType?: string
  gatewayTypeLabel?: string
  routeGroupSummary?: string
  externalProtocols?: string[]
  externalPath?: string
  allowModelList?: boolean
  sourceClientCode?: string
  createdAt: string
  updatedAt: string
  operator: string
  quotaSpec?: string
  rateLimitSpec?: string
}

export interface ClientTemplateListResult {
  items: ClientTemplateRecord[]
  total: number
  counts: {
    all: { enabled: number; total: number }
    status: Record<string, number>
    tags: Record<string, number>
  }
  filters: {
    status: ChipFilterItem[]
    tags: ChipFilterItem[]
  }
}

export interface ClientCreateRequest {
  clientCode?: string
  displayName?: string
  expiresAt?: string
  tags?: string[]
  routeIds?: string[]
  quotaSpec?: string
  rateLimitSpec?: string
  sourceTemplateCode?: string
}

export interface ClientUpdateRequest {
  displayName?: string
  tags?: string[]
  quotaSpec?: string
  rateLimitSpec?: string
  routeIds?: string[]
}

export interface ClientCreateResultVo {
  client: ClientRecord
  appKeyPlaintext: string
}

export interface ClientRotateResultVo {
  clientId: string
  appKeyPlaintext: string
  appKeyVersion: number
}

export interface ClientAppKeyCreateResultVo {
  client: ClientRecord
  appKey: ClientAppKeyVo
  appKeyPlaintext: string
}

export interface ClientAppKeyRotateResultVo {
  clientId: string
  keyId: string
  appKeyPlaintext: string
  appKeyVersion: number
}

export interface ClientTemplateCreateRequest {
  templateCode?: string
  displayName?: string
  description?: string
  tags?: string[]
  validityType?: 'days' | 'fixed' | 'never'
  validityDays?: number | null
  validityFixedDate?: string | null
  routeIds?: string[]
  quotaSpec?: string
  rateLimitSpec?: string
  sourceClientCode?: string
}
