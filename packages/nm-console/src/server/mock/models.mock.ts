import type { ModelCreateRequest, ModelListResult, ModelRecord } from '../model/domain/vo/model.vo.js'
import type { SelectOption } from '../shared/domain/vo/common.vo.js'
import { asRecord, paginate, requireString, splitList, str } from '../shared/query.js'
import { mockConflict, mockNotFound } from './mock-helpers.js'
import { toModelListResult, toModelRecord } from '../model/mapper/model.mapper.js'
import type { MockStore } from './store.js'

const TYPE_LABELS: Record<string, string> = {
  LLM: '大语言模型 (LLM)',
  Embedding: '向量模型 (Embedding)',
  Image: '图像模型 (Image)',
  Audio: '语音模型 (Audio)'
}

function normalizeModelCode(code: string): string {
  return code.trim().replace(/\//g, '~')
}

export function listModels(store: MockStore, query: Record<string, unknown>): ModelListResult & { page: number; pageSize: number } {
  const result = toModelListResult(store, query)
  const page = paginate(result.items, query, 20)
  return { ...result, items: page.items, page: page.page, pageSize: page.pageSize }
}

export function getModel(store: MockStore, code: string): ModelRecord {
  const normalized = normalizeModelCode(decodeURIComponent(code))
  const found = store.state.models.find((item) => item.code === normalized || item.id === code)
  if (!found) mockNotFound(`Model ${code}`)
  return toModelRecord(found, store)
}

export function listModelOptions(store: MockStore): { items: SelectOption[] } {
  return {
    items: store.state.models
      .filter((item) => item.status === 'enabled')
      .map((item) => ({ value: item.code, label: `${item.name}（${item.code}）` }))
  }
}

export function createModel(store: MockStore, rawBody: unknown): ModelRecord {
  store.assertOpen()
  const body = asRecord(rawBody) as ModelCreateRequest & { defaultProtocol?: unknown; metadata?: unknown; releaseDate?: unknown }
  const rawCode = requireString(asRecord(rawBody), 'modelCode')
  const code = normalizeModelCode(rawCode)
  const displayName = requireString(asRecord(rawBody), 'displayName')
  if (store.state.models.some((item) => item.code === code)) mockConflict('modelCode')
  const providerCode = str(body.primaryProviderCode)
  const provider = store.state.providers.find((item) => item.code === providerCode)
  if (providerCode !== '' && !provider) mockNotFound(`Provider ${providerCode}`)
  const modelType = str(body.modelType) || 'LLM'
  const now = store.now()
  const inputModalities = Array.isArray(body.inputModalities)
    ? body.inputModalities
    : splitList(body.inputModalities ?? 'text')
  const outputModalities = Array.isArray(body.outputModalities)
    ? body.outputModalities
    : splitList(body.outputModalities ?? 'text')
  const tags = Array.isArray(body.tags) ? body.tags.map(String) : splitList(body.tags ?? '')
  const contextWindow = typeof body.contextLength === 'number' ? body.contextLength : Number(body.contextLength ?? 128000)
  const maxTokens = typeof body.maxOutputTokens === 'number' ? body.maxOutputTokens : Number(body.maxOutputTokens ?? 4096)
  const upstreamId = str(body.primaryProviderModelId) || rawCode
  const params = asRecord(rawBody)
  const record: ModelRecord = {
    id: store.nextId('md'),
    code,
    name: displayName,
    providerCode: provider?.code ?? providerCode,
    providerName: provider?.displayName ?? providerCode,
    providerIcon: provider?.icon ?? 'zap',
    type: modelType,
    typeLabel: TYPE_LABELS[modelType] ?? modelType,
    status: str(body.status) === 'disabled' ? 'disabled' : str(body.status) === 'DRAFT' ? 'disabled' : 'disabled',
    releaseDate: str(body.releaseDate),
    contextWindow: Number.isFinite(contextWindow) ? contextWindow : 128000,
    maxTokens: Number.isFinite(maxTokens) ? maxTokens : 4096,
    inputModalities,
    outputModalities,
    modalityPreview: `${inputModalities.join('+')} → ${outputModalities.join('+')}`,
    inputModalitiesText: inputModalities.join(' · '),
    outputModalitiesText: outputModalities.join(' · '),
    tags,
    tagsText: tags.join(' · '),
    specSummary: `${Math.round((Number.isFinite(contextWindow) ? contextWindow : 128000) / 1000)}K · ${Math.round((Number.isFinite(maxTokens) ? maxTokens : 4096) / 1000)}K`,
    pricingSummary: '未定价',
    tierLabel: '',
    tiers: [],
    timeMultipliers: [],
    currency: 'USD',
    priceVersion: 'pricing@v7',
    priceEffective: '2026-09-01',
    priceVersions: [],
    suppliers: provider
      ? [
          {
            providerCode: provider.code,
            providerName: provider.displayName,
            providerIcon: provider.icon,
            providerModelId: upstreamId,
            weight: 100,
            costRate: 1,
            billingRate: 1,
            status: 'enabled',
            timeRates: null,
            keyConfigured: provider.keyStatus === 'configured',
            lastProbe: null
          }
        ]
      : [],
    providerSummary: provider ? `${provider.displayName}（主） · 共 1 个供应商模型` : '',
    primaryUpstreamId: upstreamId,
    supplierWeightTotal: '100',
    routes: { total: 0, active: 0 },
    routeSummary: '未关联路由',
    routeRefs: [],
    params: {
      temperature: str(params.temperature) || '0.7',
      topP: str(params.topP) || '0.95',
      topK: str(params.topK) || '—',
      maxTokens: str(params.maxTokensParam ?? params.maxTokens) || '4096',
      frequencyPenalty: str(params.frequencyPenalty) || '0',
      presencePenalty: str(params.presencePenalty) || '0',
      reasoningEffort: str(params.reasoningEffort) || '—',
      seed: str(params.seed) || '—',
      stopSequences: str(params.stopSequences) || '—',
      responseFormat: str(params.responseFormat) || 'text',
      capabilities: Array.isArray(params.capabilities)
        ? params.capabilities.map(String)
        : splitList(params.capabilities ?? 'text')
    },
    description: str(body.description),
    metadata: str(params.metadata),
    createdAt: now,
    updatedAt: now,
    shortDate: now.slice(5, 10),
    operator: 'admin'
  }
  store.state.models.push(record)
  return toModelRecord(record, store)
}

export function updateModel(store: MockStore, code: string, rawBody: unknown): ModelRecord {
  store.assertOpen()
  const normalized = normalizeModelCode(decodeURIComponent(code))
  const record = store.state.models.find((item) => item.code === normalized || item.id === code)
  if (!record) mockNotFound(`Model ${code}`)
  const body = asRecord(rawBody)
  if (body.displayName !== undefined && str(body.displayName) !== '') record.name = str(body.displayName)
  if (body.description !== undefined) record.description = str(body.description)
  if (body.metadata !== undefined) record.metadata = str(body.metadata)
  if (body.releaseDate !== undefined) record.releaseDate = str(body.releaseDate)
  if (body.contextLength !== undefined) record.contextWindow = Number(body.contextLength) || record.contextWindow
  if (body.maxOutputTokens !== undefined) record.maxTokens = Number(body.maxOutputTokens) || record.maxTokens
  if (body.inputModalities !== undefined) {
    record.inputModalities = Array.isArray(body.inputModalities) ? body.inputModalities.map(String) : splitList(body.inputModalities)
    record.inputModalitiesText = record.inputModalities.join(' · ')
  }
  if (body.outputModalities !== undefined) {
    record.outputModalities = Array.isArray(body.outputModalities) ? body.outputModalities.map(String) : splitList(body.outputModalities)
    record.outputModalitiesText = record.outputModalities.join(' · ')
  }
  if (body.tags !== undefined) {
    record.tags = Array.isArray(body.tags) ? body.tags.map(String) : splitList(body.tags)
    record.tagsText = record.tags.join(' · ')
  }
  record.modalityPreview = `${record.inputModalities.join('+')} → ${record.outputModalities.join('+')}`
  record.specSummary = `${Math.round(record.contextWindow / 1000)}K · ${Math.round(record.maxTokens / 1000)}K`
  record.params = {
    ...record.params,
    ...(body.temperature !== undefined ? { temperature: str(body.temperature) } : {}),
    ...(body.topP !== undefined ? { topP: str(body.topP) } : {}),
    ...(body.topK !== undefined ? { topK: str(body.topK) } : {}),
    ...(body.maxTokensParam !== undefined ? { maxTokens: str(body.maxTokensParam) } : {}),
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
  record.updatedAt = store.now()
  return toModelRecord(record, store)
}

export function setModelStatus(store: MockStore, code: string, enabled: boolean): ModelRecord {
  store.assertOpen()
  const normalized = normalizeModelCode(decodeURIComponent(code))
  const record = store.state.models.find((item) => item.code === normalized || item.id === code)
  if (!record) mockNotFound(`Model ${code}`)
  record.status = enabled ? 'enabled' : 'disabled'
  record.updatedAt = store.now()
  return toModelRecord(record, store)
}

export function deleteModel(store: MockStore, id: string): { ok: true } {
  store.assertOpen()
  const index = store.state.models.findIndex((item) => item.id === id || item.code === id)
  if (index < 0) mockNotFound(`Model ${id}`)
  store.state.models.splice(index, 1)
  return { ok: true }
}

export function invokeTestModel(store: MockStore, code: string): { ok: true; message: string; requestId: string; latencyMs: number } {
  const normalized = normalizeModelCode(decodeURIComponent(code))
  const record = store.state.models.find((item) => item.code === normalized || item.id === code)
  if (!record) mockNotFound(`Model ${code}`)
  return {
    ok: true,
    message: `Mock 调用成功：${record.name}`,
    requestId: store.nextId('dbg'),
    latencyMs: 286
  }
}
