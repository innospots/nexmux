import type { RequestLogModel } from '@nexmux/nm-core'
import { asRecord, str } from '../../shared/query.js'
import type {
  CallLogErrorVo,
  CallLogPromptRecordVo,
  CallLogRecord,
  CallLogTraceStepVo,
  CostRecord,
  RequestLogModelOptionsVo
} from '../domain/vo/ops.vo.js'

function statusLabelOf(status: string): string {
  switch (status) {
    case 'success':
      return '成功'
    case 'error':
      return '错误'
    case 'unfinished':
      return '未完成'
    case 'cancelled':
      return '已取消'
    default:
      return '其他'
  }
}

function protocolLabel(value: string | null): string {
  switch (value) {
    case 'openai-chat':
      return 'OpenAI / Chat Completions'
    case 'openai-responses':
      return 'OpenAI / Responses'
    case 'openai-embeddings':
      return 'OpenAI / Embeddings'
    case 'anthropic-messages':
      return 'Anthropic / Messages'
    default:
      return value ?? '—'
  }
}

export function compactTokens(value: number): string {
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1000) return `${(value / 1000).toFixed(1)}K`
  return String(Math.round(value))
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function subjectField(log: RequestLogModel, key: string): unknown {
  return log.subject ? log.subject[key] : undefined
}

function resolvedModel(log: RequestLogModel): Record<string, unknown> {
  return asRecord(subjectField(log, 'resolvedProviderModel'))
}

export function logProviderCode(log: RequestLogModel): string {
  return text(subjectField(log, 'providerCode')) || text(resolvedModel(log).providerCode) || log.providerId || ''
}

export function logProviderName(log: RequestLogModel): string {
  return text(subjectField(log, 'providerName')) || text(resolvedModel(log).providerName) || logProviderCode(log)
}

export function logModelCode(log: RequestLogModel): string {
  return log.modelFamily ?? text(subjectField(log, 'modelFamily')) ?? log.providerModelId ?? ''
}

export function logModelName(log: RequestLogModel): string {
  return (
    text(subjectField(log, 'displayName')) ||
    text(resolvedModel(log).displayName) ||
    text(subjectField(log, 'resolvedProviderModelName')) ||
    logModelCode(log)
  )
}

export function logClientCode(log: RequestLogModel): string {
  return text(subjectField(log, 'clientCode')) || log.clientId || ''
}

export function logClientName(log: RequestLogModel): string {
  return text(subjectField(log, 'clientName')) || logClientCode(log)
}

export function decisionOf(log: RequestLogModel): Record<string, unknown> {
  return asRecord(asRecord(log.trace).decision)
}

export function attemptsOf(log: RequestLogModel): Array<Record<string, unknown>> {
  const raw = asRecord(log.trace).attempts
  return Array.isArray(raw) ? raw.map((item) => asRecord(item)) : []
}

export function toCallLogRecord(log: RequestLogModel, retentionDays: number, now = new Date()): CallLogRecord {
  const status = log.status.toLowerCase() as CallLogRecord['status']
  const decision = decisionOf(log)
  const attempts = attemptsOf(log)
  const lastAttempt = attempts.at(-1)
  const trace = asRecord(log.trace)
  const costMeta = asRecord(log.costDetail)
  const billingUnit = str(costMeta.billingUnit) || 'CURRENCY'
  const billingText = log.billed === null || log.billed === undefined
    ? '—'
    : billingUnit === 'CREDIT'
      ? `${log.billed} 积分`
      : log.billed
  const errorCode = log.errorCode ?? null
  const error: CallLogErrorVo | null = errorCode
    ? {
        code: errorCode,
        type: log.errorType ?? 'upstream',
        message: text(asRecord(log.meta).errorMessage) || errorCode
      }
    : null
  const steps = Array.isArray(decision.steps) ? decision.steps.map(String) : []
  const traceSteps: CallLogTraceStepVo[] = steps.map((step, index) => ({
    name: `step-${index + 1}`,
    input: '',
    output: step,
    decision: status === 'success' ? 'OK' : 'ERROR',
    reason: step,
    duration: '—'
  }))
  const modelCode = logModelCode(log)
  const modelName = logModelName(log)
  const inputTokens = log.inputTokens
  const outputTokens = log.outputTokens
  const cacheRead = Number(asRecord(log.usage).cacheReadTokens ?? 0)
  const cacheWrite = Number(asRecord(log.usage).cacheWriteTokens ?? 0)
  const latencyMs = log.latencyMs ?? 0
  const scenario = {
    id: log.requestId,
    status,
    statusLabel: statusLabelOf(status),
    timeUtc: `${log.requestedAt.slice(0, 19).replace('T', ' ')} UTC`,
    timeShort: `${log.requestedAt.slice(5, 10)} ${log.requestedAt.slice(11, 19)} UTC`,
    latencyMs,
    latencyText: log.latencyMs === null ? '—' : `${latencyMs}ms`,
    userEmail: text(subjectField(log, 'userEmail')),
    clientName: logClientName(log),
    appKeyId: log.appKeyId ?? '',
    application: logClientCode(log),
    tagsText: Array.isArray(subjectField(log, 'tags')) ? (subjectField(log, 'tags') as string[]).join(' · ') : logClientCode(log),
    routeCode: log.routeCode ?? '',
    routeName: text(subjectField(log, 'routeName')) || log.routeCode || '',
    routeGroup: text(subjectField(log, 'routeGroupName')) || '未分组',
    protocol: protocolLabel(log.protocolIn),
    modelCode,
    modelName,
    providerCode: logProviderCode(log),
    providerName: logProviderName(log),
    usageText: `${compactTokens(inputTokens)} 输入 / ${compactTokens(outputTokens)} 输出`,
    totalTokensText: compactTokens(log.totalTokens),
    costText: log.cost ?? '—',
    billingText,
    httpStatusText: log.httpStatus === null ? '—' : String(log.httpStatus),
    authResult: error?.type === 'auth' ? '拒绝' : '通过（AppKey 有效）',
    strategyText: text(decision.strategyLabel) || text(decision.strategy) || text(decision.ruleName) || '—',
    upstreamLatencyText:
      lastAttempt && typeof lastAttempt.latencyMs === 'number' ? `${lastAttempt.latencyMs}ms` : '—',
    ttftText: log.ttftMs === null ? '—' : `${log.ttftMs}ms`,
    retries: Math.max(0, (log.attempts ?? 1) - 1),
    traceId: log.traceId ?? '',
    error,
    trace: traceSteps,
    pricingSnapshot: log.costDetail ? JSON.stringify(log.costDetail, null, 2) : undefined,
    requestedAt: log.requestedAt,
    latencyMsRaw: latencyMs,
    contextSummary: `${logClientName(log)} · ${text(subjectField(log, 'routeName')) || log.routeCode || '—'} · ${modelName}`,
    clientCode: logClientCode(log),
    clientIp: text(trace.clientIp),
    ingressMethod: text(asRecord(log.meta).method, 'POST'),
    ingressPath: text(asRecord(log.meta).path, '/v1/chat/completions'),
    upstreamModel: text(subjectField(log, 'upstreamModelId')) || modelCode,
    upstreamEndpoint: text(subjectField(log, 'upstreamEndpoint')),
    upstreamStatusText: lastAttempt?.httpStatus !== undefined ? String(lastAttempt.httpStatus) : (log.httpStatus === null ? '—' : String(log.httpStatus)),
    inputTokensText: compactTokens(inputTokens),
    outputTokensText: compactTokens(outputTokens),
    cacheReadTokensText: compactTokens(cacheRead),
    cacheWriteText: compactTokens(cacheWrite),
    retriesText: String(Math.max(0, (log.attempts ?? 1) - 1)),
    retentionDays,
    retentionUntil: retentionUntilOf(log.requestedAt, retentionDays),
    hasPromptMessages: false,
    hasResponseContent: false,
    costDetail: log.cost !== null || log.costDetail !== null ? toCostRecord(log) : null,
    gatewayUsage: null,
    pr: undefined
  } satisfies CallLogRecord
  void now
  return scenario
}

function retentionUntilOf(requestedAt: string, retentionDays: number): string {
  const parsed = new Date(requestedAt)
  if (Number.isNaN(parsed.getTime())) return '—'
  return new Date(parsed.getTime() + retentionDays * 86_400_000).toISOString().slice(0, 10)
}

function costNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : null
}

function moneyOf(value: unknown, fallback = '0'): string {
  const numeric = costNumber(value)
  return numeric === null ? fallback : numeric.toFixed(2)
}

export function toCostRecord(log: RequestLogModel): CostRecord {
  const cd = asRecord(log.costDetail)
  const tier = asRecord(cd.tier)
  const inputTokens = log.inputTokens
  const outputTokens = log.outputTokens
  const cacheReadTokens = Number(asRecord(log.usage).cacheReadTokens ?? 0)
  const tierInput = costNumber(tier.input) ?? 0
  const tierOutput = costNumber(tier.output) ?? 0
  const tierCacheRead = costNumber(tier.cacheRead)
  const tierCacheWrite = costNumber(tier.cacheWrite)
  const multiplier = costNumber(cd.timeMultiplier) ?? 1
  const inputCost = cd.inputCost !== undefined ? String(cd.inputCost) : ((inputTokens / 1_000_000) * tierInput * multiplier).toFixed(8)
  const outputCost = cd.outputCost !== undefined ? String(cd.outputCost) : ((outputTokens / 1_000_000) * tierOutput * multiplier).toFixed(8)
  const cacheCost =
    cd.cacheCost !== undefined
      ? String(cd.cacheCost)
      : (((cacheReadTokens / 1_000_000) * (tierCacheRead ?? 0) * multiplier).toFixed(8))
  const costPriceCode = str(cd.costPriceBookCode)
  const costPriceVersion = str(cd.costPriceVersion)
  const sellPriceCode = str(cd.sellPriceBookCode)
  const sellPriceVersion = str(cd.sellPriceVersion)
  const priceVersion = [costPriceCode ? `${costPriceCode}@v${costPriceVersion || '1'}` : '', sellPriceCode ? `${sellPriceCode}@v${sellPriceVersion || '1'}` : '']
    .filter(Boolean)
    .join(' / ')
  const upto = costNumber(tier.upto)
  const costValue = costNumber(log.cost) ?? costNumber(cd.cost) ?? 0
  const billedValue = costNumber(log.billed) ?? costNumber(cd.billed) ?? 0
  return {
    id: log.requestId,
    requestId: log.requestId,
    time: `${log.requestedAt.slice(0, 19).replace('T', ' ')} UTC`,
    shortTime: `${log.requestedAt.slice(5, 10)} ${log.requestedAt.slice(11, 19)}`,
    requestedAt: log.requestedAt,
    application: logClientCode(log),
    clientName: logClientName(log),
    appKeyId: log.appKeyId ?? '',
    alias: text(subjectField(log, 'routeAlias')) || log.routeCode || '',
    modelName: logModelName(log),
    modelCode: logModelCode(log),
    providerName: logProviderName(log),
    providerCode: logProviderCode(log),
    currency: log.currency ?? (str(cd.currency) || 'USD'),
    billingUnit: str(cd.billingUnit) || 'CURRENCY',
    priceVersion: priceVersion || '—',
    priceEffective: str(cd.effectiveAt) || log.requestedAt.slice(0, 10),
    tierUpto: upto,
    tierLabel: upto === null ? '不限' : `≤ ${upto.toLocaleString('en-US')} tokens`,
    tierDetail: `输入 $${tierInput}/1M · 输出 $${tierOutput}/1M${tierCacheRead !== null ? ` · 缓存读 $${tierCacheRead}/1M` : ''}`,
    tierInputPrice: tierInput,
    tierOutputPrice: tierOutput,
    tierCacheReadPrice: tierCacheRead,
    multiplier,
    multiplierText: `×${multiplier}`,
    multiplierRule: str(cd.timeRuleLabel) || (multiplier === 1 ? '默认时段' : '时段倍率'),
    tierPriceText: `输入 $${tierInput}/1M · 输出 $${tierOutput}/1M`,
    inputCost: String(inputCost),
    outputCost: String(outputCost),
    cacheCost,
    totalCost: String(costValue),
    inputCalcText: `${inputTokens.toLocaleString('en-US')} tokens × $${tierInput}/1M × ${multiplier}`,
    outputCalcText: `${outputTokens.toLocaleString('en-US')} tokens × $${tierOutput}/1M × ${multiplier}`,
    cacheCalcText: `${cacheReadTokens.toLocaleString('en-US')} tokens × $${tierCacheRead ?? 0}/1M × ${multiplier}`,
    contextSummary: `${logClientName(log)} · ${logModelCode(log)} · ${inputTokens + outputTokens} tokens`,
    costUsd: costValue,
    billingUsd: billedValue,
    inputTokens,
    outputTokens,
    cacheReadTokens
  }
}

export function modelOptionsOf(logs: RequestLogModel[]): RequestLogModelOptionsVo {
  const models = new Map<string, { value: string; label: string }>()
  const providers = new Map<string, { value: string; label: string }>()
  const protocols = new Map<string, { value: string; label: string }>()
  const routeGroups = new Map<string, { value: string; label: string }>()
  const gateways = new Map<string, { value: string; label: string }>()
  const routes = new Map<string, { value: string; label: string }>()
  for (const log of logs) {
    const modelCode = logModelCode(log)
    if (modelCode !== '' && !models.has(modelCode)) {
      models.set(modelCode, { value: modelCode, label: `${logModelName(log)}（${modelCode}）` })
    }
    const providerCode = logProviderCode(log)
    if (providerCode !== '' && !providers.has(providerCode)) {
      providers.set(providerCode, { value: providerCode, label: logProviderName(log) })
    }
    if (log.protocolIn && !protocols.has(log.protocolIn)) {
      protocols.set(log.protocolIn, { value: log.protocolIn, label: log.protocolIn })
    }
    const group = text(subjectField(log, 'routeGroupName'))
    if (group !== '' && !routeGroups.has(group)) routeGroups.set(group, { value: group, label: group })
    const clientCode = logClientCode(log)
    if (clientCode !== '' && !gateways.has(clientCode)) {
      gateways.set(clientCode, { value: clientCode, label: `${logClientName(log)}（${clientCode}）` })
    }
    const routeCode = log.routeCode ?? ''
    if (routeCode !== '' && !routes.has(routeCode)) {
      routes.set(routeCode, { value: routeCode, label: `${text(subjectField(log, 'routeName')) || routeCode}（${routeCode}）` })
    }
  }
  return {
    items: [{ value: 'all', label: '全部模型' }, ...models.values()],
    providers: [{ value: 'all', label: '全部供应商' }, ...providers.values()],
    protocols: [{ value: 'all', label: '全部协议' }, ...protocols.values()],
    routeGroups: [{ value: 'all', label: '全部路由组' }, ...routeGroups.values()],
    gateways: [{ value: 'all', label: '全部网关' }, ...gateways.values()],
    routes: [{ value: 'all', label: '全部路由' }, ...routes.values()]
  }
}

export function promptRecordOf(ref: Record<string, unknown> | null, detail: Record<string, unknown> | null): CallLogPromptRecordVo | undefined {
  if (!detail) return undefined
  const prompt = detail.prompt
  const response = detail.response
  return {
    policy: str(ref?.policy) || 'METADATA_ONLY',
    policyNote: detail.redaction ? '已按脱敏规则展示' : '完整内容已在本地明细日志留存',
    prompt: typeof prompt === 'string' ? prompt : JSON.stringify(prompt ?? null, null, 2),
    response: typeof response === 'string' ? response : JSON.stringify(response ?? null, null, 2)
  }
}
