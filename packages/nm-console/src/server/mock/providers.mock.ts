import type { ProviderCreateRequest, ProviderListResult, ProviderRecord, ProviderUpdateRequest, PullModelRowVo } from '../provider/domain/vo/provider.vo.js'
import type { SelectOption } from '../shared/domain/vo/common.vo.js'
import { asRecord, paginate, requireString, str } from '../shared/query.js'
import { mockConflict, mockNotFound, mockValidation } from './mock-helpers.js'
import { toProviderListResult, toProviderRecord } from '../provider/mapper/provider.mapper.js'
import type { MockStore } from './store.js'

const ICONS: Record<string, string> = {
  openai: 'zap',
  anthropic: 'sparkles',
  dashscope: 'cloud',
  deepseek: 'cpu',
  moonshot: 'moon'
}

export function listProviders(store: MockStore, query: Record<string, unknown>): ProviderListResult & { page: number; pageSize: number } {
  const result = toProviderListResult(store, query)
  const page = paginate(result.items, query, 20)
  return { ...result, items: page.items, page: page.page, pageSize: page.pageSize }
}

export function getProvider(store: MockStore, code: string): ProviderRecord {
  const found = store.state.providers.find((item) => item.code === code)
  if (!found) mockNotFound(`Provider ${code}`)
  return toProviderRecord(found, store)
}

export function listProviderOptions(store: MockStore): { items: SelectOption[] } {
  return {
    items: store.state.providers.map((item) => ({
      value: item.code,
      label: `${item.displayName}（${item.code}）`
    }))
  }
}

export function createProvider(store: MockStore, rawBody: unknown): ProviderRecord {
  store.assertOpen()
  const body = asRecord(rawBody) as ProviderCreateRequest
  const providerCode = requireString(asRecord(rawBody), 'providerCode').toLowerCase()
  const displayName = requireString(asRecord(rawBody), 'displayName')
  const baseUrl = str(body.baseUrl).trim()
  if (baseUrl === '') mockValidation('baseUrl', 'Base URL is required')
  if (store.state.providers.some((item) => item.code === providerCode)) mockConflict('providerCode')
  const now = store.now()
  const apiKey = str(body.apiKey)
  const record: ProviderRecord = {
    code: providerCode,
    name: displayName,
    displayName,
    icon: ICONS[providerCode] ?? 'zap',
    providerType: str(body.providerType) || 'COMMERCIAL',
    protocol: str((asRecord(rawBody).defaultProtocol)) || str(body.providerType) || 'openai-completions',
    family: str(body.vendorCode) || providerCode,
    status: 'enabled',
    keyStatus: apiKey === '' ? 'pending' : 'configured',
    baseUrl,
    region: str(body.region),
    timeout: typeof body.timeoutMs === 'number' ? body.timeoutMs : 60000,
    proxy: '',
    maskedKey: apiKey === '' ? '待配置' : '•••••••• (v1)',
    lastTest: null,
    capabilities: ['text'],
    routes: { total: 0, enabled: 0 },
    routeSummary: '未关联路由',
    modelCount: 0,
    enabledModelCount: 0,
    description: str(body.description),
    capabilityExtension: str(asRecord(rawBody).capabilityExtension),
    createdAt: now,
    updatedAt: now,
    operator: 'admin'
  }
  store.state.providers.push(record)
  return toProviderRecord(record, store)
}

export function updateProvider(store: MockStore, code: string, rawBody: unknown): ProviderRecord {
  store.assertOpen()
  const record = store.state.providers.find((item) => item.code === code)
  if (!record) mockNotFound(`Provider ${code}`)
  const body = asRecord(rawBody) as ProviderUpdateRequest & { skill?: unknown }
  if (body.displayName !== undefined) {
    record.displayName = str(body.displayName) || record.displayName
    record.name = record.displayName
  }
  if (body.baseUrl !== undefined && str(body.baseUrl).trim() !== '') record.baseUrl = str(body.baseUrl).trim()
  if (body.region !== undefined) record.region = str(body.region)
  if (typeof body.timeoutMs === 'number') record.timeout = body.timeoutMs
  if (body.description !== undefined) record.description = str(body.description)
  if (body.apiKey !== undefined && str(body.apiKey) !== '') {
    record.keyStatus = 'configured'
    record.maskedKey = '•••••••• (v1)'
    record.secretLastRotatedAt = store.now()
  }
  const extension = str(asRecord(rawBody).capabilityExtension)
  if (extension !== '') record.capabilityExtension = extension
  record.updatedAt = store.now()
  return toProviderRecord(record, store)
}

export function setProviderStatus(store: MockStore, code: string, enabled: boolean): ProviderRecord {
  store.assertOpen()
  const record = store.state.providers.find((item) => item.code === code)
  if (!record) mockNotFound(`Provider ${code}`)
  record.status = enabled ? 'enabled' : 'disabled'
  record.updatedAt = store.now()
  return toProviderRecord(record, store)
}

export function deleteProvider(store: MockStore, code: string): { ok: true } {
  store.assertOpen()
  const record = store.state.providers.find((item) => item.code === code)
  if (!record) mockNotFound(`Provider ${code}`)
  if (record.keyStatus === 'configured' || record.keyStatus === 'pending') {
    // Deleting a provider is a destructive mock action; keep it allowed only when unreferenced.
    const referenced = store.state.models.some((model) => model.providerCode === code)
    if (referenced) mockValidation('code', 'Provider is referenced by models and cannot be deleted')
  }
  store.state.providers = store.state.providers.filter((item) => item.code !== code)
  return { ok: true }
}

export function testProviderConnection(store: MockStore, code: string): { ok: boolean; latencyMs: number; detail: string } {
  const record = store.state.providers.find((item) => item.code === code)
  if (!record) mockNotFound(`Provider ${code}`)
  const ok = record.keyStatus === 'configured' && record.status === 'enabled'
  const result = ok
    ? { ok: true, latencyMs: 286, detail: '连接正常（mock）' }
    : { ok: false, latencyMs: 0, detail: record.keyStatus !== 'configured' ? '未配置 API Key' : 'Provider 已停用' }
  record.lastTest = { ...result, time: store.now() }
  return result
}

export function pullProviderModels(store: MockStore, code: string): PullModelRowVo[] {
  const record = store.state.providers.find((item) => item.code === code)
  if (!record) mockNotFound(`Provider ${code}`)
  const existing = new Set(store.state.models.map((model) => model.primaryUpstreamId))
  const catalog = record.code === 'openai'
    ? ['gpt-4o-mini', 'gpt-4.1', 'o3-mini']
    : record.code === 'anthropic'
      ? ['claude-haiku-4', 'claude-opus-4']
      : ['mock-model-a', 'mock-model-b']
  return catalog.map((id) => ({
    id,
    name: id,
    local: existing.has(id) ? '已存在' : '新增'
  }))
}
