import type { ChipFilterItem } from '../../../shared/domain/vo/common.vo.js'

export interface ModelTierVo {
  upto: number | null
  input: number
  output: number
  cacheRead: number | null
  cacheWrite: number | null
}

export interface ModelTimeMultiplierVo {
  name: string
  days: string
  start: string
  end: string
  rate: number
}

export interface ModelSupplierVo {
  providerCode: string
  providerName: string
  providerIcon: string
  providerModelId: string
  upstreamModelId: string
  displayName: string
  contextWindow: number | null
  maxOutput: number | null
  costPriceBookCode: string | null
  costRateValue: number
  routeCount: number
  weight: number
  costRate: number
  billingRate: number
  status: 'enabled' | 'disabled'
  timeRates: ModelTimeMultiplierVo[] | null
  keyConfigured: boolean
  lastProbe: { ok: boolean; time: string; detail?: string } | null
}

export interface ModelRouteRefVo {
  name: string
  alias: string
  type: string
  weight: number
  status: string
  health: string
}

export interface ModelParamsVo {
  temperature: string
  topP: string
  topK: string
  maxTokens: string
  frequencyPenalty: string
  presencePenalty: string
  reasoningEffort: string
  seed: string
  stopSequences: string
  responseFormat: string
  capabilities: string[]
}

export interface ModelRecord {
  id: string
  code: string
  name: string
  providerCode: string
  providerName: string
  providerIcon: string
  type: string
  typeLabel: string
  status: 'enabled' | 'disabled'
  releaseDate: string
  contextWindow: number
  maxTokens: number
  inputModalities: string[]
  outputModalities: string[]
  modalityPreview: string
  inputModalitiesText: string
  outputModalitiesText: string
  tags: string[]
  tagsText: string
  specSummary: string
  pricingSummary: string
  costPriceBookCode: string
  costRate: string
  tierLabel: string
  tiers: ModelTierVo[]
  timeMultipliers: ModelTimeMultiplierVo[]
  currency: string
  priceVersion: string
  priceEffective: string
  priceVersions: Array<{
    version: string
    effective: string
    current: boolean
    status: string
    summary: string
    note: string
  }>
  suppliers: ModelSupplierVo[]
  providerSummary: string
  primaryUpstreamId: string
  supplierWeightTotal: string
  routes: { total: number; active: number }
  routeSummary: string
  routeRefs: ModelRouteRefVo[]
  params: ModelParamsVo
  description: string
  metadata: string
  createdAt: string
  updatedAt: string
  shortDate: string
  operator: string
}

export interface ModelListResult {
  items: ModelRecord[]
  total: number
  counts: {
    all: { enabled: number; total: number }
    types: Record<string, number>
    providers: Record<string, number>
  }
  filters: {
    type: ChipFilterItem[]
    providers: ChipFilterItem[]
  }
}

export interface ModelCreateRequest {
  modelCode?: string
  displayName?: string
  modelType?: string
  primaryProviderCode?: string
  primaryProviderModelId?: string
  primaryUpstreamProtocol?: string | null
  contextLength?: number
  maxOutputTokens?: number
  inputModalities?: string[]
  outputModalities?: string[]
  tags?: string[]
  description?: string
  status?: string
  releaseDate?: string
  metadata?: string
  defaultProtocol?: string | null
  capabilityExtension?: string
}
