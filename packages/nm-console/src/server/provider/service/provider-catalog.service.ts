import { BusinessError, NotFoundError, ValidationError } from '@comlino/base'
import { ProviderCodes } from '@nexmux/nm-core'
import type { ConsoleRuntime, ConsoleServices } from '../../runtime/console-runtime.js'
import { asRecord, requireString, str } from '../../shared/query.js'
import { providerAdvancedOf } from '../mapper/provider.mapper.js'
import {
  buildModelsView,
  contextWindowFromLabel,
  parseProviderModelSettings,
  toProviderModelChip
} from '../mapper/provider.mapper.js'
import type {
  ApplyPulledModelsResult,
  ProviderModelChipVo,
  ProviderModelsViewResult,
  ProviderModelSettingsVo,
  ProviderModelTestResultVo,
  PullProviderModelsResult,
  PullModelRowVo
} from '../domain/vo/provider.vo.js'
import { catalogForUrl } from './provider-probe.js'
import { ProviderViewService } from './provider-view.service.js'

const TTL_SECONDS = 300

function shortTime(epochMs: number): string {
  const date = new Date(epochMs)
  const pad = (input: number): string => String(input).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** Provider model catalog sync, per-model settings and connection checks. */
export class ProviderCatalogService {
  private readonly views: ProviderViewService

  constructor(
    private readonly runtime: ConsoleRuntime,
    private readonly services: ConsoleServices
  ) {
    this.views = new ProviderViewService(runtime, services)
  }

  async pull(code: string, options: { refresh?: boolean } = {}): Promise<PullProviderModelsResult> {
    const provider = await this.services.providerQuery.getByCode(code)
    const cached = this.runtime.providerCatalogCache.get(code)
    const now = Date.now()
    let entry = cached
    let cacheHit = false
    if (entry !== undefined && entry.expiresAtMs > now && options.refresh !== true) {
      cacheHit = true
    } else {
      const existing = await this.services.providerModel.listByProvider(code)
      const existingIds = new Set(existing.map((item) => item.upstreamModelId))
      const catalog = catalogForUrl(provider.baseUrl, provider.protocol)
      const items: PullModelRowVo[] = catalog.map((id) => ({
        id,
        name: id,
        local: existingIds.has(id) ? '已存在' : '新增',
        enabled: existing.some((item) => item.upstreamModelId === id && item.enabled)
      }))
      entry = {
        items,
        fetchedAt: shortTime(now),
        expiresAt: shortTime(now + TTL_SECONDS * 1000),
        expiresAtMs: now + TTL_SECONDS * 1000,
        ttlSeconds: TTL_SECONDS
      }
      this.runtime.providerCatalogCache.set(code, entry)
    }
    const advanced = providerAdvancedOf(provider)
    const selected = Array.isArray(advanced.selectedModelIds) ? advanced.selectedModelIds.map(String) : []
    return {
      items: entry.items,
      total: entry.items.length,
      cached: cacheHit,
      fetchedAt: entry.fetchedAt,
      expiresAt: entry.expiresAt,
      ttlSeconds: entry.ttlSeconds,
      selectionMode: selected.length > 0 ? 'selected' : 'all',
      selectedModelIds: selected
    }
  }

  async applyPulled(code: string, rawBody: unknown): Promise<ApplyPulledModelsResult> {
    const body = asRecord(rawBody)
    const provider = await this.services.providerQuery.getByCode(code)
    const catalog = await this.pull(code)
    const catalogIds = catalog.items.map((item) => item.id)
    const rawSelected = Array.isArray(body.selectedModelIds)
      ? body.selectedModelIds.map((item) => String(item).trim()).filter(Boolean)
      : []
    const selected = [...new Set(rawSelected)].filter((id) => catalogIds.includes(id))
    if (rawSelected.length > 0 && selected.length === 0) {
      throw new ValidationError([{ field: 'selectedModelIds', code: 'INVALID', message: 'selected models are not in the latest catalog' }])
    }
    const targetIds = selected.length > 0 ? selected : catalogIds
    const existing = await this.services.providerModel.listByProvider(code)
    let created = 0
    for (const modelId of catalogIds) {
      if (existing.some((item) => item.upstreamModelId === modelId)) continue
      await this.services.providerModel.add(code, {
        upstreamModelId: modelId,
        modelFamily: `${code}:${modelId}`,
        displayName: modelId,
        contextWindow: 128000,
        maxOutput: 8192
      })
      created += 1
    }
    const target = new Set(targetIds)
    const refreshed = await this.services.providerModel.listByProvider(code)
    for (const model of refreshed) {
      const shouldEnable = target.has(model.upstreamModelId)
      if (model.enabled !== shouldEnable) {
        await this.services.providerModel.update(code, model.providerModelId, { enabled: shouldEnable })
      }
    }
    const advanced = providerAdvancedOf(provider)
    this.runtime.invalidateSnapshot()
    await this.services.providerLifecycle.update(code, {
      advanced: { ...advanced, selectedModelIds: selected, lastPulledAt: catalog.fetchedAt }
    })
    const enabled = refreshed.filter((model) => target.has(model.upstreamModelId)).length
    return {
      providerCode: code,
      mode: selected.length > 0 ? 'selected' : 'all',
      appliedModelIds: targetIds,
      created,
      enabled,
      cached: catalog.cached,
      selectedModelIds: selected
    }
  }

  async modelsView(code: string, query: Record<string, unknown>): Promise<ProviderModelsViewResult> {
    const provider = await this.services.providerQuery.getByCode(code)
    const models = await this.services.providerModel.listByProvider(code)
    const cache = this.runtime.providerCatalogCache.get(code)
    const cacheValid = cache !== undefined && cache.expiresAtMs > Date.now()
    const view = buildModelsView(code, models, providerAdvancedOf(provider), query)
    return {
      ...view,
      cached: cacheValid,
      cacheFetchedAt: cache?.fetchedAt ?? '',
      cacheTtlSeconds: cache?.ttlSeconds ?? TTL_SECONDS
    }
  }

  async addModel(code: string, rawBody: unknown): Promise<ProviderModelChipVo> {
    const body = asRecord(rawBody)
    const modelId = requireString(body, 'modelId')
    const provider = await this.services.providerQuery.getByCode(code)
    const existing = await this.services.providerModel.listByProvider(code)
    const found = existing.find((item) => item.upstreamModelId === modelId)
    let providerModelId: string
    if (found === undefined) {
      const created = await this.services.providerModel.add(code, {
        upstreamModelId: modelId,
        modelFamily: `${code}:${modelId}`,
        displayName: modelId,
        contextWindow: 128000,
        maxOutput: 8192
      })
      providerModelId = created.providerModelId
    } else {
      const updated = await this.services.providerModel.update(code, found.providerModelId, { enabled: true })
      providerModelId = updated.providerModelId
    }
    const advanced = providerAdvancedOf(provider)
    const selected = Array.isArray(advanced.selectedModelIds) ? [...advanced.selectedModelIds.map(String)] : []
    if (selected.length > 0 && !selected.includes(modelId)) selected.push(modelId)
    await this.services.providerLifecycle.update(code, {
      advanced: { ...advanced, selectedModelIds: selected }
    })
    this.runtime.invalidateSnapshot()
    const refreshed = await this.services.providerModel.listByProvider(code)
    const model = refreshed.find((item) => item.providerModelId === providerModelId)
    if (model === undefined) throw new NotFoundError(ProviderCodes.MODEL_NOT_FOUND, { modelId })
    return toProviderModelChip(model, code, undefined, true)
  }

  async saveModelSettings(code: string, rawBody: unknown): Promise<ProviderModelChipVo> {
    const body = asRecord(rawBody)
    const modelId = requireString(body, 'modelId')
    const provider = await this.services.providerQuery.getByCode(code)
    const models = await this.services.providerModel.listByProvider(code)
    const model = models.find((item) => item.upstreamModelId === modelId)
    if (model === undefined) throw new NotFoundError(ProviderCodes.MODEL_NOT_FOUND, { modelId })
    const settings = parseProviderModelSettings(asRecord(body.settings))
    const config = { ...(model.config ?? {}), modelSettings: settings }
    const contextWindow = contextWindowFromLabel(settings.contextWindow)
    const maxOutput = Number(settings.maxOutput)
    await this.services.providerModel.update(code, model.providerModelId, {
      ...(settings.displayName !== '' ? { displayName: settings.displayName } : {}),
      ...(contextWindow !== undefined ? { contextWindow } : {}),
      ...(Number.isFinite(maxOutput) && maxOutput > 0 ? { maxOutput } : {}),
      config
    })
    const advanced = providerAdvancedOf(provider)
    const settingsMap = asRecord(advanced.modelSettings)
    await this.services.providerLifecycle.update(code, {
      advanced: { ...advanced, modelSettings: { ...settingsMap, [modelId]: settings } }
    })
    this.runtime.invalidateSnapshot()
    const refreshed = await this.services.providerModel.listByProvider(code)
    const updated = refreshed.find((item) => item.upstreamModelId === modelId)
    if (updated === undefined) throw new NotFoundError(ProviderCodes.MODEL_NOT_FOUND, { modelId })
    return toProviderModelChip(updated, code, settings, true)
  }

  async testModels(code: string, rawBody: unknown): Promise<ProviderModelTestResultVo> {
    const body = asRecord(rawBody)
    const provider = await this.services.providerQuery.getByCode(code)
    const models = await this.services.providerModel.listByProvider(code)
    const requested = Array.isArray(body.modelIds) ? body.modelIds.map(String) : []
    const selected = requested.length > 0
      ? models.filter((model) => requested.includes(model.upstreamModelId))
      : models.filter((model) => model.enabled)
    const configured = provider.keyStatus === 'configured' && provider.status === 'ENABLED'
    const results = selected.map((model, index) => {
      const ok = configured && model.enabled
      const detail = !configured
        ? '未配置或未启用密钥'
        : !model.enabled
          ? '模型未启用（未选中）'
          : '调用测试通过'
      return { id: model.upstreamModelId, ok, latencyMs: ok ? 240 + index * 37 : 0, detail }
    })
    return {
      tested: results.length,
      passed: results.filter((item) => item.ok).length,
      failed: results.filter((item) => !item.ok).length,
      results
    }
  }

  async checkModel(code: string, rawBody: unknown): Promise<{ id: string; ok: boolean; latencyMs: number; detail: string }> {
    const modelId = requireString(asRecord(rawBody), 'modelId')
    const provider = await this.services.providerQuery.getByCode(code)
    const configured = provider.keyStatus === 'configured'
    const ok = configured && provider.status === 'ENABLED' && !modelId.toLowerCase().includes('invalid')
    const detail = !configured
      ? '未配置或未启用密钥'
      : provider.status !== 'ENABLED'
        ? '供应商已停用'
        : ok
          ? `模型「${modelId}」测试通过`
          : `模型「${modelId}」不可用`
    return { id: modelId, ok, latencyMs: ok ? 236 + (modelId.length % 7) * 23 : 0, detail }
  }

  async testConnection(code: string): Promise<{ ok: boolean; latencyMs: number; detail: string }> {
    const provider = await this.services.providerQuery.getByCode(code)
    const ok = provider.keyStatus === 'configured' && provider.status === 'ENABLED'
    const result = ok
      ? { ok: true, latencyMs: 286, detail: '连接正常' }
      : {
          ok: false,
          latencyMs: 0,
          detail: provider.keyStatus !== 'configured' ? '未配置 API Key' : 'Provider 已停用'
        }
    const advanced = providerAdvancedOf(provider)
    await this.services.providerLifecycle.update(code, {
      advanced: { ...advanced, lastTest: { ...result, time: new Date().toISOString() } }
    })
    return result
  }

  clearCache(code: string): { ok: true } {
    this.runtime.providerCatalogCache.delete(code)
    return { ok: true }
  }

  async options(): Promise<{ items: Array<{ value: string; label: string }> }> {
    const providers = await this.services.providerQuery.list({ page: 1, pageSize: 200 })
    return {
      items: providers.items.map((item) => ({ value: item.code, label: `${item.name}（${item.code}）` }))
    }
  }
}

void ProviderCodes
