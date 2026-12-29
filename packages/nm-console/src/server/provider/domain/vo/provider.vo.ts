import type { ChipFilterItem, LastTestVo } from '../../../shared/domain/vo/common.vo.js'

export interface ProviderModelRowVo {
  code: string
  name: string
  type: string
  providerModelId: string
  pricing: string
  status: 'ONLINE' | 'OFFLINE'
  routes: number
}

export interface ProviderRecord {
  code: string
  name: string
  displayName: string
  icon: string
  providerType: string
  protocol: string
  family: string
  status: 'enabled' | 'disabled'
  keyStatus: 'configured' | 'pending' | 'none'
  baseUrl: string
  region: string
  timeout: number
  proxy: string
  maskedKey: string
  lastTest: LastTestVo | null
  capabilities: string[]
  routes: { total: number; enabled: number }
  routeSummary: string
  models?: ProviderModelRowVo[]
  modelCount: number
  enabledModelCount: number
  description: string
  capabilityExtension: string
  createdAt: string
  updatedAt: string
  operator: string
  upstreamEndpoint?: string
  secretLastRotatedAt?: string
}

export interface ProviderListResult {
  items: ProviderRecord[]
  total: number
  counts: {
    all: { enabled: number; total: number }
    status: Record<string, number>
    types: Record<string, { enabled: number; total: number }>
  }
  filters: {
    status: ChipFilterItem[]
    types: ChipFilterItem[]
  }
}

export interface ProviderCreateRequest {
  providerCode?: string
  displayName?: string
  providerType?: string
  vendorCode?: string
  baseUrl?: string
  region?: string
  timeoutMs?: number
  iconUri?: string
  description?: string
  apiKey?: string
}

export interface ProviderUpdateRequest {
  displayName?: string
  baseUrl?: string
  region?: string
  timeoutMs?: number
  apiKey?: string
  description?: string
}

export interface PullModelRowVo {
  id: string
  name: string
  local: '已存在' | '新增'
}
