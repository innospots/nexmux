import { ValidationError } from '@comlino/base'
import type { ProviderModel } from '@nexmux/nm-core'
import type { ConsoleRuntime, ConsoleServices } from '../../runtime/console-runtime.js'
import { asRecord, splitList, str } from '../../shared/query.js'
import {
  DEFAULT_PROVIDER_ADVANCED,
  maskApiKey,
  maskApiKeys,
  pickAdvanced,
  sanitizeAdvanced
} from '../domain/constant/provider-advanced.js'
import type { ProviderRecord } from '../domain/vo/provider.vo.js'
import { ProviderViewService } from './provider-view.service.js'
import { ProviderTemplateService } from './provider-template.service.js'
import { recordAuditDiff } from '../../shared/audit-diff.js'

const DEFAULT_ICONS: Record<string, string> = {
  openai: 'zap',
  anthropic: 'sparkles',
  dashscope: 'cloud',
  deepseek: 'brain',
  moonshot: 'moon',
  ollama: 'terminal'
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function metaOf(model: ProviderModel): Record<string, unknown> {
  return (model.advanced ?? {}) as Record<string, unknown>
}

/** Provider create/update/status/delete commands mapped onto core domain services. */
export class ProviderCommandService {
  private readonly views: ProviderViewService

  constructor(
    private readonly runtime: ConsoleRuntime,
    private readonly services: ConsoleServices,
    private readonly actorId = 'system'
  ) {
    this.views = new ProviderViewService(runtime, services)
  }

  private auditSnapshot(model: ProviderModel): Record<string, unknown> {
    return {
      code: model.code,
      name: model.name,
      icon: model.icon,
      category: model.category,
      description: model.description,
      protocol: model.protocol,
      baseUrl: model.baseUrl,
      sourceTemplate: model.sourceTemplate,
      advanced: model.advanced
    }
  }

  async create(rawBody: unknown): Promise<ProviderRecord> {
    const body = asRecord(rawBody)
    const templateCode = str(body.templateCode).trim()
    const templateService = new ProviderTemplateService(this.runtime)
    const template = templateCode !== '' ? templateService.requireCreateTemplate(templateCode) : undefined
    const displayName = str(body.displayName).trim() || template?.name || ''
    if (displayName === '') {
      throw new ValidationError([{ field: 'displayName', code: 'REQUIRED', message: 'displayName is required' }])
    }
    const explicit = str(body.providerCode).trim().toLowerCase()
    let code = explicit || slugify(displayName) || 'provider'
    if (await this.exists(code)) {
      if (explicit !== '') {
        // Let the core service produce the canonical conflict code.
        await this.services.providerLifecycle.create({ code, name: displayName, protocol: 'openai-chat', baseUrl: 'https://invalid.local' })
      }
      let suffix = 2
      while (await this.exists(`${code}-${suffix}`)) suffix += 1
      code = `${code}-${suffix}`
    }
    const baseUrl = str(body.baseUrl).trim() || template?.baseUrl || ''
    if (baseUrl === '') {
      throw new ValidationError([{ field: 'baseUrl', code: 'REQUIRED', message: 'baseUrl is required' }])
    }
    const protocol = str(body.defaultProtocol) || str(body.protocol) || template?.protocol || 'openai-completions'
    const apiKey = str(body.apiKey).trim()
    const providerType = str(body.providerType) || template?.providerType || 'COMMERCIAL'
    const family = str(body.vendorCode) || templateCode || code
    const capabilities = splitList(body.capabilities ?? template?.capabilities ?? ['text'])
    const advancedInput = pickAdvanced(body) ?? {}
    const meta: Record<string, unknown> = {
      ...advancedInput,
      ...(template !== undefined ? { adapterId: template.adapterId ?? template.protocol } : {}),
      providerType,
      family,
      capabilities,
      region: str(body.region),
      timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : Number(body.timeoutMs) || 60000,
      capabilityExtension: str(body.capabilityExtension),
      ...(apiKey !== ''
        ? {
            keyItems: [
              ...(Array.isArray(advancedInput.keyItems) ? advancedInput.keyItems : []),
              { id: 'key-1', name: '默认密钥', masked: maskApiKey(apiKey), enabled: true }
            ]
          }
        : {})
    }
    const created = await this.services.providerLifecycle.create({
      code,
      name: displayName,
      protocol,
      baseUrl,
      icon: str(body.icon) || template?.icon || DEFAULT_ICONS[code] || 'sparkles',
      category: providerType,
      description: str(body.description),
      sourceTemplate: templateCode === '' ? null : templateCode,
      advanced: meta
    })
    if (apiKey !== '') {
      await this.services.providerCredential.add(code, { name: '默认密钥', secret: apiKey })
    } else if (body.keyItems !== undefined) {
      await this.services.providerLifecycle.update(code, { advanced: meta })
    }
    const modelIds = splitList(body.models ?? template?.models ?? [])
    for (const modelId of modelIds) {
      await this.services.providerModel.add(code, {
        upstreamModelId: modelId,
        modelFamily: `${code}:${modelId}`,
        displayName: modelId,
        contextWindow: 128000,
        maxOutput: 8192
      })
    }
    if (modelIds.length > 0) {
      await this.services.providerLifecycle.update(code, {
        advanced: { ...meta, selectedModelIds: modelIds, lastPulledAt: new Date().toISOString().slice(11, 19) }
      })
    }
    this.runtime.invalidateSnapshot()
    await recordAuditDiff(this.runtime.audit, {
      actorId: this.actorId,
      action: 'nexmux.provider.create',
      resource: 'nexmux.console.provider:manage',
      targetId: created.code,
      before: null,
      after: { ...this.auditSnapshot(created), providerType, capabilities, models: modelIds }
    })
    return this.views.recordOf(await this.services.providerQuery.getByCode(code))
  }

  async update(code: string, rawBody: unknown): Promise<ProviderRecord> {
    const body = asRecord(rawBody)
    const existing = await this.services.providerQuery.getByCode(code)
    const meta = { ...metaOf(existing) }
    const patch: {
      name?: string
      icon?: string | null
      description?: string | null
      protocol?: string
      baseUrl?: string
      category?: string | null
      healthStatus?: string
      advanced?: Record<string, unknown> | null
    } = {}
    if (body.displayName !== undefined && str(body.displayName).trim() !== '') patch.name = str(body.displayName).trim()
    if (body.baseUrl !== undefined && str(body.baseUrl).trim() !== '') patch.baseUrl = str(body.baseUrl).trim()
    if (body.defaultProtocol !== undefined && str(body.defaultProtocol) !== '') patch.protocol = str(body.defaultProtocol)
    if (body.icon !== undefined && str(body.icon) !== '') patch.icon = str(body.icon)
    if (body.description !== undefined) patch.description = str(body.description)
    if (body.providerType !== undefined && str(body.providerType) !== '') {
      patch.category = str(body.providerType)
      meta.providerType = str(body.providerType)
    }
    if (body.vendorCode !== undefined) meta.family = str(body.vendorCode)
    if (body.region !== undefined) meta.region = str(body.region)
    if (body.timeoutMs !== undefined) meta.timeoutMs = Number(body.timeoutMs) || 60000
    if (body.capabilities !== undefined) meta.capabilities = splitList(body.capabilities)
    if (body.capabilityExtension !== undefined) meta.capabilityExtension = str(body.capabilityExtension)
    const picked = pickAdvanced(body)
    if (picked !== undefined) Object.assign(meta, sanitizeAdvanced(picked))
    const apiKey = str(body.apiKey).trim()
    if (apiKey !== '') {
      await this.services.providerCredential.add(code, { name: '新密钥', secret: apiKey })
      const items = Array.isArray(meta.keyItems) ? [...meta.keyItems] : []
      items.push({ id: `key-${items.length + 1}`, name: '新密钥', masked: maskApiKey(apiKey), enabled: true })
      meta.keyItems = items
      meta.lastSecretRotatedAt = new Date().toISOString()
      meta.maskedKey = maskApiKeys(apiKey)
    }
    const apiKeys = str(body.apiKeys).trim()
    if (apiKeys !== '') {
      const lines = apiKeys.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
      for (const [index, secret] of lines.entries()) {
        await this.services.providerCredential.add(code, { name: `密钥 ${index + 1}`, secret })
      }
      meta.maskedKey = maskApiKeys(apiKeys)
      meta.lastSecretRotatedAt = new Date().toISOString()
    }
    if (picked !== undefined || Object.keys(meta).length > 0) {
      patch.advanced = { ...DEFAULT_PROVIDER_ADVANCED, ...meta }
    }
    if (Array.isArray(body.keyItems)) {
      const normalized = body.keyItems.filter((item) => item !== null && typeof item === 'object')
      const enabled = normalized.filter((item) => (item as Record<string, unknown>).enabled !== false).length
      patch.advanced = {
        ...(patch.advanced ?? { ...DEFAULT_PROVIDER_ADVANCED, ...meta }),
        keyItems: normalized
      }
      if (normalized.length === 0) await this.setProviderKeyStatus(code, 'none')
      else if (enabled === 0) await this.setProviderKeyStatus(code, 'pending')
    }
    const updated = await this.services.providerLifecycle.update(code, patch)
    if (body.status === 'enabled' || body.status === 'disabled') {
      await this.services.providerLifecycle.setStatus(code, body.status === 'enabled' ? 'ENABLED' : 'DISABLED')
    }
    this.runtime.invalidateSnapshot()
    await recordAuditDiff(this.runtime.audit, {
      actorId: this.actorId,
      action: 'nexmux.provider.update',
      resource: 'nexmux.console.provider:manage',
      targetId: code,
      before: this.auditSnapshot(existing),
      after: this.auditSnapshot(updated)
    })
    return this.views.recordOf((await this.services.providerQuery.getByCode(code)) ?? updated)
  }

  async setStatus(code: string, status: 'ENABLED' | 'DISABLED'): Promise<ProviderRecord> {
    const updated = await this.services.providerLifecycle.setStatus(code, status)
    this.runtime.invalidateSnapshot()
    return this.views.recordOf(updated)
  }

  async delete(code: string): Promise<{ ok: true }> {
    await this.services.providerLifecycle.delete(code)
    this.runtime.invalidateSnapshot()
    return { ok: true }
  }

  private async exists(code: string): Promise<boolean> {
    try {
      await this.services.providerQuery.getByCode(code)
      return true
    } catch {
      return false
    }
  }

  private async setProviderKeyStatus(code: string, keyStatus: 'pending' | 'none'): Promise<void> {
    const current = await this.services.providerQuery.getByCode(code)
    // keyStatus is maintained by credential services; an explicit empty key list
    // only toggles the availability flag without inventing stored credentials.
    await this.services.providerLifecycle.update(code, {
      advanced: { ...DEFAULT_PROVIDER_ADVANCED, ...metaOf(current), keyStatus }
    })
  }
}
