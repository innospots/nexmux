import type { SelectOption } from '../../../shared/domain/vo/common.vo.js'

export interface CallLogErrorVo {
  code: string
  type: string
  message: string
}

export interface CallLogTraceStepVo {
  name: string
  input: string
  output: string
  decision: string
  reason: string
  duration: string
}

export interface CallLogPromptRecordVo {
  policy: string
  policyNote: string
  prompt: string
  response: string
}

export interface CallLogRecord {
  id: string
  status: 'success' | 'error' | 'unfinished' | 'cancelled' | 'other'
  statusLabel: string
  timeUtc: string
  timeShort: string
  latencyMs: number
  latencyText: string
  userEmail: string
  clientName: string
  appKeyId: string
  application: string
  tagsText: string
  routeCode: string
  routeName: string
  routeGroup: string
  protocol: string
  modelCode: string
  modelName: string
  providerCode: string
  providerName: string
  usageText: string
  totalTokensText: string
  costText: string
  billingText: string
  httpStatusText: string
  authResult: string
  strategyText: string
  upstreamLatencyText: string
  ttftText: string
  retries: number
  traceId: string
  error?: CallLogErrorVo | null
  trace?: CallLogTraceStepVo[]
  pr?: CallLogPromptRecordVo
  pricingSnapshot?: string
  requestedAt?: string
  latencyMsRaw?: number
  contextSummary?: string
  clientCode?: string
  clientIp?: string
  ingressMethod?: string
  ingressPath?: string
  upstreamModel?: string
  upstreamEndpoint?: string
  upstreamStatusText?: string
  inputTokensText?: string
  outputTokensText?: string
  cacheReadTokensText?: string
  cacheWriteText?: string
  retriesText?: string
  retentionDays?: number
  retentionUntil?: string
  promptMessages?: Array<{ role: string; content: string }>
  responseContent?: string
  hasPromptMessages?: boolean
  hasResponseContent?: boolean
  costDetail?: CostRecord | null
  gatewayUsage?: Record<string, unknown> | null
  detailAvailable?: boolean
  detailUnavailableReason?: string
  detailExpiresAt?: string
}

export interface CallLogListResult {
  items: CallLogRecord[]
  total: number
  filteredText: string
  retentionDays: number
  detailRetentionDays?: number
}

export interface CostRecord {
  id: string
  requestId?: string
  time: string
  shortTime: string
  requestedAt?: string
  application: string
  clientName: string
  appKeyId: string
  alias: string
  modelName: string
  modelCode?: string
  providerName: string
  providerCode?: string
  currency: string
  billingUnit?: string
  priceVersion: string
  priceEffective: string
  tierUpto: number | null
  tierLabel: string
  tierDetail: string
  tierInputPrice: number
  tierOutputPrice: number
  tierCacheReadPrice: number | null
  multiplier: number
  multiplierText: string
  multiplierRule: string
  tierPriceText: string
  inputCost: string
  outputCost: string
  cacheCost: string
  totalCost: string
  inputCalcText: string
  outputCalcText: string
  cacheCalcText: string
  contextSummary: string
  costUsd?: number
  billingUsd?: number
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
}

export interface CostListResult {
  items: CostRecord[]
  total: number
}

export interface RequestLogModelOptionsVo {
  items: SelectOption[]
  providers: SelectOption[]
  protocols: SelectOption[]
  routeGroups: SelectOption[]
  gateways: SelectOption[]
  routes: SelectOption[]
}
