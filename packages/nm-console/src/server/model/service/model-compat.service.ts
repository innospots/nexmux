import { NotFoundError, ValidationError } from '@comlino/base'
import { ProviderCodes, type PriceBookModel, type ProviderModelView, type RouteModel } from '@nexmux/nm-core'
import type { ConsoleRuntime, ConsoleServices } from '../../runtime/console-runtime.js'
import type { ProviderRecord } from '../../provider/domain/vo/provider.vo.js'
import { DebugService } from '../../debug/service/debug.service.js'
import { ProviderViewService } from '../../provider/service/provider-view.service.js'
import { asRecord, includesText, requireString, splitList, str } from '../../shared/query.js'
import type {
  ModelListResult,
  ModelParamsVo,
  ModelRecord,
  ModelRouteRefVo,
  ModelSupplierVo,
  ModelTimeMultiplierVo,
  ModelTierVo
} from '../domain/vo/model.vo.js'
import type { SelectOption } from '../../shared/domain/vo/common.vo.js'

const TYPE_LABELS: Record<string, string> = {
  LLM: '大语言模型 (LLM)',
  Embedding: '向量模型 (Embedding)',
  Image: '图像模型 (Image)',
  Audio: '语音模型 (Audio)'
}

interface FamilyPricing {
  code: string | null
  versions: PriceBookModel[]
  active: PriceBookModel | null
  display: PriceBookModel | null
  baseCurrency: string
}

interface FamilyData {
  family: string
  records: Array<{ provider: ProviderRecord; view: ProviderModelView }>
  primary: { provider: ProviderRecord; view: ProviderModelView }
  routes: RouteModel[]
  pricing: FamilyPricing
}

const DAY_LABELS: Record<string, string> = {
  SUN: '周日',
  MON: '周一',
  TUE: '周二',
  WED: '周三',
  THU: '周四',
  FRI: '周五',
  SAT: '周六'
}
const DAY_ORDER = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']

function normalizeDays(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((day) => String(day).trim().toUpperCase())
    .filter((day, index, list) => day !== '' && list.indexOf(day) === index)
}

function daysText(raw: unknown): string {
  const days = normalizeDays(raw)
  if (days.length === 0 || days.length === 7) return '每天'
  return DAY_ORDER.filter((day) => days.includes(day))
    .map((day) => DAY_LABELS[day] ?? day)
    .join('、')
}

function parseTimeRates(raw: unknown): ModelTimeMultiplierVo[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null
  return raw
    .filter((item): item is Record<string, unknown> => item !== null && typeof item === 'object')
    .map((item) => {
      const rateValue = item.multiplier ?? item.rate ?? '1'
      return {
        name: `${daysText(item.days)} ${str(item.start) || '00:00'}-${str(item.end) || '00:00'} ×${str(rateValue) || '1'}`,
        days: daysText(item.days),
        start: str(item.start) || '00:00',
        end: str(item.end) || '00:00',
        rate: Number(rateValue) || 1
      }
    })
}

function configOf(view: ProviderModelView): Record<string, unknown> {
  return asRecord(view.config)
}

function normalizeFamily(raw: string): string {
  return raw.trim().replace(/\//g, '~').replace(/~+/g, '~')
}

function familyFromCode(modelCode: string, providerCode: string): string {
  const normalized = modelCode.trim().replace(/\//g, '~')
  if (normalized.includes('~')) return normalized.replace('~', ':')
  if (normalized.includes(':')) return normalized
  return `${providerCode}:${normalized}`
}

function routeRefsOf(models: ProviderModelView[], routes: RouteModel[]): ModelRouteRefVo[] {
  const ids = new Set(models.map((model) => model.providerModelId))
  const refs: ModelRouteRefVo[] = []
  for (const route of routes) {
    for (const member of route.config?.members ?? []) {
      if (!ids.has(member.providerModelId)) continue
      refs.push({
        name: route.name,
        alias: route.alias,
        type: route.type === 'pool' ? '多模型池' : '单模型',
        weight: member.weight ?? 0,
        status: route.status === 'ENABLED' ? '启用' : route.status === 'DISABLED' ? '停用' : '草稿',
        health: route.status === 'ENABLED' ? 'HEALTHY' : route.status === 'DISABLED' ? 'DEGRADED' : 'DRAFT'
      })
    }
  }
  return refs
}

function paramsOf(config: Record<string, unknown>): ModelParamsVo {
  const params = asRecord(config.params)
  const raw = (key: string, fallback: string): string => str(params[key]) || str(config[key]) || fallback
  const capabilities = Array.isArray(params.capabilities)
    ? params.capabilities.map(String)
    : splitList(params.capabilities ?? config.capabilities ?? 'text')
  return {
    temperature: raw('temperature', '0.7'),
    topP: raw('topP', '0.95'),
    topK: raw('topK', '—'),
    maxTokens: raw('maxTokensParam', '4096'),
    frequencyPenalty: raw('frequencyPenalty', '0'),
    presencePenalty: raw('presencePenalty', '0'),
    reasoningEffort: raw('reasoningEffort', '—'),
    seed: raw('seed', '—'),
    stopSequences: raw('stopSequences', '—'),
    responseFormat: raw('responseFormat', 'text'),
    capabilities
  }
}

function toRecord(data: FamilyData): ModelRecord {
  const { primary, records, routes, family, pricing } = data
  const config = configOf(primary.view)
  const provider = primary.provider
  const type = str(config.modelType) || 'LLM'
  const inputModalities = Array.isArray(config.inputModalities)
    ? config.inputModalities.map(String)
    : splitList(config.inputModalities ?? 'text')
  const outputModalities = Array.isArray(config.outputModalities)
    ? config.outputModalities.map(String)
    : splitList(config.outputModalities ?? 'text')
  const tags = Array.isArray(config.tags) ? config.tags.map(String) : splitList(config.tags ?? provider.family)
  const contextWindow = Math.max(...records.map((item) => item.view.contextWindow ?? 0), 0)
  const maxTokens = Math.max(...records.map((item) => item.view.maxOutput ?? 0), 0)
  const enabled = records.some((item) => item.view.enabled && item.provider.status === 'enabled')
  const refs = routeRefsOf(records.map((item) => item.view), routes)
  const active = routes.filter((route) => route.status === 'ENABLED' && refs.some((ref) => ref.alias === route.alias)).length
  const code = family.includes(':') ? family.replace(/:/g, '~') : normalizeFamily(family)
  const routesByModel = new Map<string, Array<NonNullable<RouteModel['config']>['members'][number]>>()
  for (const route of routes) {
    for (const member of route.config?.members ?? []) {
      const list = routesByModel.get(member.providerModelId) ?? []
      list.push(member)
      routesByModel.set(member.providerModelId, list)
    }
  }
  const suppliers: ModelSupplierVo[] = records.map((item) => {
    const memberRefs = routesByModel.get(item.view.providerModelId) ?? []
    const member = memberRefs[0]
    const override = asRecord(member?.override)
    const costRateValue = Number(item.view.costRate ?? 1)
    return {
      providerCode: item.provider.code,
      providerName: item.provider.name,
      providerIcon: item.provider.icon ?? 'sparkles',
      providerModelId: item.view.providerModelId,
      upstreamModelId: item.view.upstreamModelId,
      displayName: item.view.displayName ?? item.view.upstreamModelId,
      contextWindow: item.view.contextWindow ?? null,
      maxOutput: item.view.maxOutput ?? null,
      costPriceBookCode: item.view.costPriceBookCode ?? null,
      costRateValue,
      routeCount: memberRefs.length,
      weight: typeof member?.weight === 'number' ? member.weight : 0,
      costRate: costRateValue,
      billingRate: typeof override.billingRate === 'number' ? override.billingRate : 1,
      status: item.view.enabled && item.provider.status === 'enabled' ? 'enabled' : 'disabled',
      timeRates: parseTimeRates(override.timeRates),
      keyConfigured: item.provider.keyStatus === 'configured',
      lastProbe: item.provider.lastTest ?? null
    }
  })
  const priceBook = pricing.display
  const costPriceBookCode = pricing.code ?? ''
  const tiers: ModelTierVo[] = (priceBook?.tiers ?? []).map((tier) => ({
    upto: tier.upto,
    input: Number(tier.input),
    output: Number(tier.output),
    cacheRead: tier.cacheRead === null ? null : Number(tier.cacheRead),
    cacheWrite: tier.cacheWrite === null ? null : Number(tier.cacheWrite)
  }))
  const timeMultipliers: ModelTimeMultiplierVo[] = (priceBook?.timeRules ?? []).map((rule) => ({
    name: `${daysText(rule.days)} ${rule.start}-${rule.end} ×${rule.multiplier}`,
    days: daysText(rule.days),
    start: rule.start,
    end: rule.end,
    rate: Number(rule.multiplier) || 1
  }))
  const firstTier = priceBook?.tiers[0]
  const pricingSummary = costPriceBookCode === ''
    ? '未定价'
    : priceBook === null
      ? `成本方案 ${costPriceBookCode}（未定价）`
      : `成本方案 ${costPriceBookCode} · ${priceBook.currency} ${firstTier?.input ?? '0'}/${firstTier?.output ?? '0'}${priceBook.status !== 'ACTIVE' ? `（${priceBook.status}）` : ''}`
  const priceVersions = [...pricing.versions]
    .sort((left, right) => right.version - left.version)
    .map((version) => ({
      version: String(version.version),
      effective: (version.effectiveAt ?? version.updatedAt).slice(0, 10),
      current: version.status === 'ACTIVE',
      status: version.status,
      summary: `${version.status} · ${version.tiers.length} 档${version.timeRules.length > 0 ? ` · ${version.timeRules.length} 时段` : ''} · ${version.currency}`,
      note: version.note ?? ''
    }))
  const priceEffective = (
    pricing.active?.effectiveAt ??
    priceBook?.effectiveAt ??
    priceBook?.updatedAt ??
    primary.view.updatedAt
  ).slice(0, 10)
  return {
    id: family,
    code,
    name: primary.view.displayName ?? primary.view.upstreamModelId,
    providerCode: provider.code,
    providerName: provider.name,
    providerIcon: provider.icon ?? 'sparkles',
    type,
    typeLabel: TYPE_LABELS[type] ?? type,
    status: enabled ? 'enabled' : 'disabled',
    releaseDate: str(config.releaseDate),
    contextWindow: contextWindow || 128000,
    maxTokens: maxTokens || 4096,
    inputModalities,
    outputModalities,
    modalityPreview: `${inputModalities.join('+')} → ${outputModalities.join('+')}`,
    inputModalitiesText: inputModalities.join(' · '),
    outputModalitiesText: outputModalities.join(' · '),
    tags,
    tagsText: tags.join(' · '),
    specSummary: `${Math.round((contextWindow || 128000) / 1000)}K · ${Math.round((maxTokens || 4096) / 1000)}K`,
    pricingSummary,
    costPriceBookCode,
    costRate: primary.view.costRate ?? '',
    tierLabel: priceBook?.status ?? '',
    tiers,
    timeMultipliers,
    currency: priceBook?.currency ?? pricing.baseCurrency,
    priceVersion: priceBook ? String(priceBook.version) : '',
    priceEffective,
    priceVersions,
    suppliers,
    providerSummary: suppliers.length === 1
      ? `${provider.name}（主） · 共 1 个供应商模型`
      : `${provider.name}（主） · 共 ${suppliers.length} 个供应商模型`,
    primaryUpstreamId: primary.view.upstreamModelId,
    supplierWeightTotal: String(suppliers.reduce((sum, supplier) => sum + supplier.weight, 0)),
    routes: { total: refs.length, active },
    routeSummary: refs.length === 0 ? '未关联路由' : `${refs.length} 条路由引用（${active} 条活跃）`,
    routeRefs: refs,
    params: paramsOf(config),
    description: str(config.description) || provider.description,
    metadata: str(config.metadata),
    createdAt: primary.view.createdAt,
    updatedAt: primary.view.updatedAt,
    shortDate: primary.view.createdAt.slice(5, 10),
    operator: provider.operator
  }
}

/** Legacy `/api/d/models*` compatibility view over provider model catalog entries. */
export class ModelCompatService {
  private readonly providerViews: ProviderViewService

  constructor(
    private readonly runtime: ConsoleRuntime,
    private readonly services: ConsoleServices
  ) {
    this.providerViews = new ProviderViewService(runtime, services)
  }

  async families(): Promise<{ data: FamilyData[]; routes: RouteModel[] }> {
    const providers = await this.services.providerQuery.list({ page: 1, pageSize: 200 })
    const routes = await this.services.route.list()
    const baseCurrency = str(await this.runtime.settings.get('nexmux.service.currency')) || 'USD'
    const pricingCache = new Map<string, PriceBookModel[]>()
    const loadVersions = async (code: string): Promise<PriceBookModel[]> => {
      if (code === '') return []
      const cached = pricingCache.get(code)
      if (cached !== undefined) return cached
      let versions: PriceBookModel[] = []
      try {
        versions = await this.services.pricing.getByCode(code)
      } catch {
        versions = []
      }
      pricingCache.set(code, versions)
      return versions
    }
    const byFamily = new Map<string, Array<{ provider: ProviderRecord; view: ProviderModelView }>>()
    for (const provider of providers.items) {
      const record = await this.providerViews.recordOf(provider)
      const models = await this.services.providerModel.listByProvider(provider.code)
      for (const view of models) {
        const list = byFamily.get(view.modelFamily) ?? []
        list.push({ provider: record, view })
        byFamily.set(view.modelFamily, list)
      }
    }
    const result: FamilyData[] = []
    for (const [family, records] of byFamily) {
      const primary = records.find((item) => item.view.enabled && item.provider.status === 'enabled') ?? records[0]!
      const bookCode =
        primary.view.costPriceBookCode ??
        records.find((item) => item.view.costPriceBookCode != null)?.view.costPriceBookCode ??
        null
      const versions = bookCode !== null ? await loadVersions(bookCode) : []
      const active = versions.find((version) => version.status === 'ACTIVE') ?? null
      const display = active ?? [...versions].sort((left, right) => right.version - left.version)[0] ?? null
      result.push({
        family,
        records,
        primary,
        routes,
        pricing: { code: bookCode, versions, active, display, baseCurrency }
      })
    }
    return { data: result, routes }
  }

  async list(query: Record<string, unknown>): Promise<ModelListResult & { page: number; pageSize: number }> {
    const { data } = await this.families()
    const records = data.map(toRecord)
    const keyword = str(query.keyword).trim()
    const typeFilter = str(query.type) || 'all'
    const providerFilter = splitList(query.providers)
    const filtered = records.filter((item) => {
      if (typeFilter !== 'all' && item.type.toLowerCase() !== typeFilter.toLowerCase()) return false
      if (providerFilter.length > 0 && !providerFilter.includes(item.providerCode)) return false
      return includesText([item.name, item.code, item.providerName, item.tagsText], keyword)
    })
    const page = Math.max(1, Math.floor(Number(query.page ?? query.pageNo) || 1))
    const pageSize = Math.min(200, Math.max(1, Math.floor(Number(query.pageSize) || 20)))
    const start = (page - 1) * pageSize
    const typeCounts: Record<string, number> = {}
    for (const item of records) typeCounts[item.type] = (typeCounts[item.type] ?? 0) + 1
    const providerCounts: Record<string, number> = {}
    for (const item of records) providerCounts[item.providerCode] = (providerCounts[item.providerCode] ?? 0) + 1
    return {
      items: filtered.slice(start, start + pageSize),
      total: filtered.length,
      page,
      pageSize,
      counts: {
        all: { enabled: records.filter((item) => item.status === 'enabled').length, total: records.length },
        types: typeCounts,
        providers: providerCounts
      },
      filters: {
        type: [
          { value: 'all', text: `全部 ${records.length}` },
          ...['LLM', 'Embedding', 'Image', 'Audio'].map((type) => ({
            value: type,
            text: `${TYPE_LABELS[type]} ${typeCounts[type] ?? 0}`
          }))
        ],
        providers: [
          { value: 'all', text: `全部 ${records.length}` },
          ...Object.keys(providerCounts)
            .sort()
            .map((code) => ({ value: code, text: `${code} ${providerCounts[code] ?? 0}` }))
        ]
      }
    }
  }

  async get(key: string): Promise<ModelRecord> {
    const decoded = decodeURIComponent(key)
    const { data } = await this.families()
    const found = data.find((item) => {
      if (item.family === decoded) return true
      if (toRecord(item).code === decoded || normalizeFamily(decoded) === toRecord(item).code) return true
      return item.records.some((record) => record.view.providerModelId === decoded)
    })
    if (!found) throw new NotFoundError()
    return toRecord(found)
  }

  async create(rawBody: unknown): Promise<ModelRecord> {
    const body = asRecord(rawBody)
    const rawCode = requireString(body, 'modelCode')
    const displayName = str(body.displayName) || rawCode
    let providerCode = str(body.primaryProviderCode).trim()
    if (providerCode === '' && rawCode.includes('~')) providerCode = rawCode.split('~')[0] ?? ''
    if (providerCode === '') {
      throw new ValidationError([{ field: 'primaryProviderCode', code: 'REQUIRED', message: 'primaryProviderCode is required' }])
    }
    const provider = await this.services.providerQuery.getByCode(providerCode).catch(() => {
      throw new NotFoundError(ProviderCodes.NOT_FOUND, { code: providerCode })
    })
    const enabled = body.enabled !== undefined
      ? body.enabled === true || body.enabled === 'true'
      : body.status !== undefined
        ? str(body.status) === 'enabled'
        : true
    const upstream = str(body.primaryProviderModelId).trim() || rawCode.replace(/^[^~]*~/, '')
    const family = familyFromCode(rawCode, provider.code)
    const contextWindow = Number(body.contextLength) || 128000
    const maxOutput = Number(body.maxOutputTokens) || 4096
    const config: Record<string, unknown> = {
      modelType: str(body.modelType) || 'LLM',
      inputModalities: Array.isArray(body.inputModalities) ? body.inputModalities : splitList(body.inputModalities ?? 'text'),
      outputModalities: Array.isArray(body.outputModalities) ? body.outputModalities : splitList(body.outputModalities ?? 'text'),
      tags: Array.isArray(body.tags) ? body.tags : splitList(body.tags ?? ''),
      description: str(body.description),
      releaseDate: str(body.releaseDate),
      metadata: str(body.metadata),
      defaultProtocol: body.defaultProtocol ?? null,
      capabilityExtension: str(body.capabilityExtension),
      params: {
        temperature: str(body.temperature) || '0.7',
        topP: str(body.topP) || '0.95',
        topK: str(body.topK) || '—',
        maxTokensParam: str(body.maxTokensParam ?? body.maxTokens) || String(maxOutput),
        frequencyPenalty: str(body.frequencyPenalty) || '0',
        presencePenalty: str(body.presencePenalty) || '0',
        reasoningEffort: str(body.reasoningEffort) || '—',
        seed: str(body.seed) || '—',
        stopSequences: str(body.stopSequences) || '—',
        responseFormat: str(body.responseFormat) || 'text',
        capabilities: Array.isArray(body.capabilities) ? body.capabilities : splitList(body.capabilities ?? 'text')
      }
    }
    await this.services.providerModel.add(provider.code, {
      upstreamModelId: upstream,
      modelFamily: family,
      displayName,
      contextWindow,
      maxOutput,
      enabled,
      config,
      ...(str(body.costPriceBookCode) !== '' ? { costPriceBookCode: str(body.costPriceBookCode) } : {}),
      ...(body.costRate !== undefined && str(body.costRate) !== '' ? { costRate: str(body.costRate) } : {})
    })
    this.runtime.invalidateSnapshot()
    return this.get(family)
  }

  async update(key: string, rawBody: unknown): Promise<ModelRecord> {
    const body = asRecord(rawBody)
    const { data } = await this.families()
    const decoded = decodeURIComponent(key)
    const found = data.find((item) => item.family === decoded || toRecord(item).code === decoded || item.records.some((r) => r.view.providerModelId === decoded))
    if (!found) throw new NotFoundError()
    const primary = found.primary
    const currentConfig = configOf(primary.view)
    const paramsPatch = {
      ...(body.temperature !== undefined ? { temperature: str(body.temperature) } : {}),
      ...(body.topP !== undefined ? { topP: str(body.topP) } : {}),
      ...(body.topK !== undefined ? { topK: str(body.topK) } : {}),
      ...(body.maxTokensParam !== undefined ? { maxTokensParam: str(body.maxTokensParam) } : {}),
      ...(body.frequencyPenalty !== undefined ? { frequencyPenalty: str(body.frequencyPenalty) } : {}),
      ...(body.presencePenalty !== undefined ? { presencePenalty: str(body.presencePenalty) } : {}),
      ...(body.reasoningEffort !== undefined ? { reasoningEffort: str(body.reasoningEffort) } : {}),
      ...(body.seed !== undefined ? { seed: str(body.seed) } : {}),
      ...(body.stopSequences !== undefined ? { stopSequences: str(body.stopSequences) } : {}),
      ...(body.responseFormat !== undefined ? { responseFormat: str(body.responseFormat) } : {}),
      ...(body.capabilities !== undefined
        ? { capabilities: Array.isArray(body.capabilities) ? body.capabilities.map(String) : splitList(body.capabilities) }
        : {})
    }
    const config = {
      ...currentConfig,
      ...(body.modelType !== undefined ? { modelType: str(body.modelType) } : {}),
      ...(body.inputModalities !== undefined ? { inputModalities: Array.isArray(body.inputModalities) ? body.inputModalities : splitList(body.inputModalities) } : {}),
      ...(body.outputModalities !== undefined ? { outputModalities: Array.isArray(body.outputModalities) ? body.outputModalities : splitList(body.outputModalities) } : {}),
      ...(body.tags !== undefined ? { tags: Array.isArray(body.tags) ? body.tags : splitList(body.tags) } : {}),
      ...(body.description !== undefined ? { description: str(body.description) } : {}),
      ...(body.releaseDate !== undefined ? { releaseDate: str(body.releaseDate) } : {}),
      ...(body.metadata !== undefined ? { metadata: str(body.metadata) } : {}),
      ...(body.capabilityExtension !== undefined ? { capabilityExtension: str(body.capabilityExtension) } : {}),
      params: { ...asRecord(currentConfig.params), ...paramsPatch }
    }
    const contextWindow = Number(body.contextLength)
    const maxOutput = Number(body.maxOutputTokens)
    await this.services.providerModel.update(primary.provider.code, primary.view.providerModelId, {
      ...(body.displayName !== undefined && str(body.displayName) !== '' ? { displayName: str(body.displayName) } : {}),
      ...(Number.isFinite(contextWindow) && contextWindow > 0 ? { contextWindow } : {}),
      ...(Number.isFinite(maxOutput) && maxOutput > 0 ? { maxOutput } : {}),
      ...(body.modelCode !== undefined && str(body.modelCode) !== '' ? { modelFamily: familyFromCode(str(body.modelCode), primary.provider.code) } : {}),
      ...(body.costPriceBookCode !== undefined ? { costPriceBookCode: str(body.costPriceBookCode) || null } : {}),
      ...(body.costRate !== undefined ? { costRate: str(body.costRate) || null } : {}),
      ...(body.enabled !== undefined
        ? { enabled: body.enabled === true || body.enabled === 'true' }
        : body.status !== undefined
          ? { enabled: str(body.status) === 'enabled' }
          : {}),
      config
    })
    this.runtime.invalidateSnapshot()
    const targetFamily = body.modelCode !== undefined && str(body.modelCode) !== '' ? familyFromCode(str(body.modelCode), primary.provider.code) : found.family
    return this.get(targetFamily)
  }

  async setStatus(key: string, enabled: boolean): Promise<ModelRecord> {
    const { data } = await this.families()
    const decoded = decodeURIComponent(key)
    const found = data.find((item) => item.family === decoded || toRecord(item).code === decoded || item.records.some((r) => r.view.providerModelId === decoded))
    if (!found) throw new NotFoundError()
    for (const record of found.records) {
      await this.services.providerModel.setEnabled(record.provider.code, record.view.providerModelId, enabled)
    }
    this.runtime.invalidateSnapshot()
    return this.get(found.family)
  }

  async delete(key: string): Promise<{ ok: true }> {
    const { data } = await this.families()
    const decoded = decodeURIComponent(key)
    const found = data.find((item) => item.family === decoded || toRecord(item).code === decoded || item.records.some((r) => r.view.providerModelId === decoded))
    if (!found) throw new NotFoundError()
    for (const record of found.records) {
      await this.services.providerModel.delete(record.provider.code, record.view.providerModelId)
    }
    this.runtime.invalidateSnapshot()
    return { ok: true }
  }

  async invokeTest(key: string, rawBody?: unknown): Promise<{
    ok: boolean
    message: string
    reply: string
    requestId: string
    latencyMs: number
    tokensIn: number
    tokensOut: number
    status: number
  }> {
    const body = asRecord(rawBody)
    const record = await this.get(key)
    const text = str(body.prompt) || str(body.text) || 'ping'
    const debug = new DebugService(this.runtime, this.services)
    const result = await debug.modelInvoke({
      modelCode: record.code,
      systemPrompt: str(body.systemPrompt),
      text,
      chatParams: asRecord(body.chatParams)
    })
    const ok = result.status >= 200 && result.status < 300
    return {
      ok,
      message: ok ? result.reply : result.reply.replace(/^【调用失败 \d+】/, ''),
      reply: result.reply,
      requestId: result.requestId,
      latencyMs: result.latencyMs,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      status: result.status
    }
  }

  private findFamily(data: FamilyData[], key: string): FamilyData | undefined {
    const decoded = decodeURIComponent(key)
    return data.find((item) => {
      if (item.family === decoded) return true
      if (toRecord(item).code === decoded || normalizeFamily(decoded) === toRecord(item).code) return true
      return item.records.some((record) => record.view.providerModelId === decoded)
    })
  }

  async addSupplier(key: string, rawBody: unknown): Promise<ModelRecord> {
    const body = asRecord(rawBody)
    const { data } = await this.families()
    const found = this.findFamily(data, key)
    if (!found) throw new NotFoundError()
    const providerCode = str(body.providerCode).trim()
    if (providerCode === '') {
      throw new ValidationError([{ field: 'providerCode', code: 'REQUIRED', message: 'providerCode is required' }])
    }
    const upstreamModelId = str(body.upstreamModelId).trim()
    if (upstreamModelId === '') {
      throw new ValidationError([{ field: 'upstreamModelId', code: 'REQUIRED', message: 'upstreamModelId is required' }])
    }
    const contextWindow = Number(body.contextWindow)
    const maxOutput = Number(body.maxOutput)
    const costPriceBookCode = str(body.costPriceBookCode).trim()
    const costRate = str(body.costRate).trim()
    await this.services.providerModel.add(providerCode, {
      upstreamModelId,
      modelFamily: found.family,
      displayName: str(body.displayName).trim() || upstreamModelId,
      ...(Number.isFinite(contextWindow) && contextWindow > 0 ? { contextWindow } : {}),
      ...(Number.isFinite(maxOutput) && maxOutput > 0 ? { maxOutput } : {}),
      enabled: body.enabled !== false && body.enabled !== 'false',
      ...(costPriceBookCode !== '' ? { costPriceBookCode } : {}),
      ...(costRate !== '' ? { costRate } : {})
    })
    this.runtime.invalidateSnapshot()
    return this.get(found.family)
  }

  async updateSupplier(key: string, providerModelId: string, rawBody: unknown): Promise<ModelRecord> {
    const body = asRecord(rawBody)
    const { data } = await this.families()
    const found = this.findFamily(data, key)
    if (!found) throw new NotFoundError()
    const target = found.records.find((record) => record.view.providerModelId === providerModelId)
    if (!target) throw new NotFoundError(ProviderCodes.MODEL_NOT_FOUND, { providerModelId })
    const contextWindow = Number(body.contextWindow)
    const maxOutput = Number(body.maxOutput)
    const patch = {
      ...(body.displayName !== undefined
        ? { displayName: str(body.displayName).trim() || target.view.upstreamModelId }
        : {}),
      ...(body.contextWindow !== undefined
        ? { contextWindow: Number.isFinite(contextWindow) && contextWindow > 0 ? contextWindow : null }
        : {}),
      ...(body.maxOutput !== undefined
        ? { maxOutput: Number.isFinite(maxOutput) && maxOutput > 0 ? maxOutput : null }
        : {}),
      ...(body.costPriceBookCode !== undefined
        ? { costPriceBookCode: str(body.costPriceBookCode).trim() || null }
        : {}),
      ...(body.costRate !== undefined ? { costRate: str(body.costRate).trim() || null } : {})
    }
    if (Object.keys(patch).length > 0) {
      await this.services.providerModel.update(target.provider.code, providerModelId, patch)
    }
    if (body.enabled !== undefined) {
      await this.services.providerModel.setEnabled(
        target.provider.code,
        providerModelId,
        body.enabled === true || body.enabled === 'true'
      )
    }
    this.runtime.invalidateSnapshot()
    return this.get(found.family)
  }

  async deleteSupplier(key: string, providerModelId: string): Promise<{ ok: true }> {
    const { data } = await this.families()
    const found = this.findFamily(data, key)
    if (!found) throw new NotFoundError()
    const target = found.records.find((record) => record.view.providerModelId === providerModelId)
    if (!target) throw new NotFoundError(ProviderCodes.MODEL_NOT_FOUND, { providerModelId })
    await this.services.providerModel.delete(target.provider.code, providerModelId)
    this.runtime.invalidateSnapshot()
    return { ok: true }
  }

  async options(): Promise<{ items: SelectOption[] }> {
    const { data } = await this.families()
    return {
      items: data.map(toRecord).filter((record) => record.status === 'enabled').map((record) => ({
        value: record.code,
        label: `${record.name}（${record.code}）`
      }))
    }
  }
}

