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
  /** Enabled provider with a configured credential. */
  available: boolean
  /** Models that can currently serve traffic (0 when the provider is unavailable). */
  availableModelCount: number
  description: string
  capabilityExtension: string
  /** Optional advanced provider settings collected by the custom onboarding form (mock only). */
  advanced?: Record<string, unknown>
  /** Human-readable summary of advanced.timeMultipliers for detail views. */
  timeMultipliersText?: string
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

export type ProviderTemplateCategory = 'vendor' | 'cloud' | 'relay' | 'local'

export interface ProviderTemplateVo {
  code: string
  name: string
  icon: string
  category: ProviderTemplateCategory
  categoryLabel: string
  description: string
  baseUrl: string
  protocol: string
  protocolLabel: string
  providerType: string
  capabilities: string[]
  capabilitiesText: string
  models: string[]
  modelsText: string
  installed: boolean
  installedProviderCode?: string
  installedAvailable?: boolean
  vendorKey?: string
  endpoints?: Record<string, unknown>
  links?: Record<string, unknown>
  descriptionI18n?: Record<string, { name?: string; description?: string }>
  source?: string
  adapterId?: string
}

export interface ProviderTemplateListResult {
  items: ProviderTemplateVo[]
  total: number
  counts: {
    all: number
    installed: number
    available: number
  }
  filters: {
    category: ChipFilterItem[]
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
  templateCode?: string
  icon?: string
  defaultProtocol?: string
  models?: string
  capabilities?: string[] | string
  advanced?: Record<string, unknown>
}

export interface ProviderUpdateRequest {
  displayName?: string
  providerType?: string
  defaultProtocol?: string
  icon?: string
  status?: string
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
  enabled?: boolean
}

export interface PullProviderModelsResult {
  items: PullModelRowVo[]
  total: number
  cached: boolean
  fetchedAt: string
  expiresAt: string
  ttlSeconds: number
  selectionMode: 'all' | 'selected'
  selectedModelIds: string[]
}

export interface ApplyPulledModelsResult {
  providerCode: string
  mode: 'all' | 'selected'
  appliedModelIds: string[]
  created: number
  enabled: number
  cached: boolean
  selectedModelIds: string[]
}

export interface ProviderModelSettingsVo {
  displayName: string
  aliasOf: string
  contextWindow: string
  maxOutput: string
  reasoningEffort: string
  priceInput: string
  priceOutput: string
  priceCacheRead: string
  priceCacheWrite: string
  priceLongContext: string
  supportsImage: boolean
  protocol: string
  thinkingLevels: string[]
  headers: Array<{ key: string; value: string }>
  systemPrompt: string
}

export interface ProviderModelChipVo {
  id: string
  code: string
  name: string
  series: string
  contextLabel: string
  status: 'enabled' | 'disabled'
  selected: boolean
  enabled: boolean
  latest: boolean
  isFree: boolean
  isNew: boolean
  isLimited: boolean
  pricing: string
  configured: boolean
  settings?: ProviderModelSettingsVo
}

export interface ProviderModelGroupVo {
  key: string
  label: string
  models: ProviderModelChipVo[]
}

export interface ProviderModelsViewResult {
  providerCode: string
  filters: ChipFilterItem[]
  groups: ProviderModelGroupVo[]
  total: number
  filteredTotal: number
  selectedCount: number
  availableCount: number
  activeFilter: string
  keyword: string
  lastPulledAt: string
  cached: boolean
  cacheFetchedAt: string
  cacheTtlSeconds: number
  ttlSeconds: number
}

export interface ProviderModelTestResultVo {
  tested: number
  passed: number
  failed: number
  results: Array<{ id: string; ok: boolean; latencyMs: number; detail: string }>
}
