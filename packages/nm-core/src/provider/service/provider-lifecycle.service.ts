import { BusinessError, NotFoundError, ValidationError } from '@comlino/base'
import { assertSafeOutboundUrl, OutboundUrlError, privateOutboundAllowed } from '../../shared/security/ssrf-guard.js'
import type { DatabaseService } from '@comlino/core/database'
import { ProviderCodes } from '../../shared/domain/status/nexmux.status.js'
import { toProviderModel, type ProviderModel } from '../domain/model/provider.model.js'
import {
  ProviderCredentialRepository,
  ProviderModelRepository,
  ProviderRepository
} from '../repository/provider.repository.js'

export interface CreateProviderInput {
  code: string
  name: string
  protocol: string
  baseUrl: string
  icon?: string | null
  category?: string | null
  description?: string | null
  sourceTemplate?: string | null
  advanced?: Record<string, unknown> | null
  timeoutMs?: number
}

export interface UpdateProviderInput {
  name?: string
  icon?: string | null
  category?: string | null
  description?: string | null
  protocol?: string
  baseUrl?: string
  advanced?: Record<string, unknown> | null
  healthStatus?: string
}

/** Provider lifecycle: create/update/status/delete with reference checks. */
export class ProviderLifecycleService {
  private readonly providers: ProviderRepository
  private readonly models: ProviderModelRepository
  private readonly credentials: ProviderCredentialRepository

  constructor(db: DatabaseService, actorId = 'system') {
    this.providers = new ProviderRepository(db, actorId)
    this.models = new ProviderModelRepository(db)
    this.credentials = new ProviderCredentialRepository(db)
  }

  async create(input: CreateProviderInput): Promise<ProviderModel> {
    this.validateCode(input.code)
    this.validateName(input.name)
    this.validateProtocol(input.protocol)
    const baseUrl = this.normalizeBaseUrl(input.baseUrl)
    const existing = await this.providers.findByCode(input.code)
    if (existing) throw new BusinessError(ProviderCodes.CODE_EXISTS, { code: input.code })
    const advanced = { ...(input.advanced ?? {}) }
    if (input.timeoutMs !== undefined) advanced.timeoutMs = input.timeoutMs
    const entity = await this.providers.create({
      code: input.code,
      name: input.name,
      icon: input.icon ?? null,
      category: (input.category ?? 'custom').toUpperCase(),
      description: input.description ?? null,
      protocol: input.protocol,
      baseUrl,
      status: 'ENABLED',
      keyStatus: 'pending',
      available: false,
      healthStatus: 'unknown',
      sourceTemplate: input.sourceTemplate ?? null,
      advancedJson: Object.keys(advanced).length > 0 ? advanced : null
    })
    return toProviderModel(entity)
  }

  async update(code: string, patch: UpdateProviderInput): Promise<ProviderModel> {
    const entity = await this.requireByCode(code)
    const data: Record<string, unknown> = {}
    if (patch.name !== undefined) {
      this.validateName(patch.name)
      data.name = patch.name
    }
    if (patch.protocol !== undefined) {
      this.validateProtocol(patch.protocol)
      data.protocol = patch.protocol
    }
    if (patch.baseUrl !== undefined) data.baseUrl = this.normalizeBaseUrl(patch.baseUrl)
    if (patch.icon !== undefined) data.icon = patch.icon
    if (patch.category !== undefined) data.category = patch.category
    if (patch.description !== undefined) data.description = patch.description
    if (patch.healthStatus !== undefined) data.healthStatus = patch.healthStatus
    if (patch.advanced !== undefined) data.advancedJson = patch.advanced
    const updated = await this.providers.update(entity.providerId, data)
    return toProviderModel(updated)
  }

  async setStatus(code: string, status: 'ENABLED' | 'DISABLED'): Promise<ProviderModel> {
    const entity = await this.requireByCode(code)
    const available = status === 'ENABLED' && entity.keyStatus === 'configured'
    const updated = await this.providers.update(entity.providerId, { status, available })
    return toProviderModel(updated)
  }

  async delete(code: string): Promise<void> {
    const entity = await this.requireByCode(code)
    const modelCount = await this.models.countByProvider(entity.providerId)
    if (modelCount > 0) throw new BusinessError(ProviderCodes.IN_USE, { code, modelCount })
    const credentialCount = await this.credentials.countByProvider(entity.providerId)
    if (credentialCount > 0) throw new BusinessError(ProviderCodes.IN_USE, { code, credentialCount })
    await this.providers.delete(entity.providerId)
  }

  private async requireByCode(code: string) {
    const entity = await this.providers.findByCode(code)
    if (!entity) throw new NotFoundError(ProviderCodes.NOT_FOUND, { code })
    return entity
  }

  private validateCode(code: string): void {
    if (!/^[a-z0-9][a-z0-9._-]{1,63}$/i.test(code)) {
      throw new ValidationError([{ field: 'code', code: 'INVALID', message: 'invalid provider code' }])
    }
  }

  private validateName(name: string): void {
    if (name.trim().length === 0 || name.length > 128) {
      throw new ValidationError([{ field: 'name', code: 'INVALID', message: 'name is required (max 128)' }])
    }
  }

  private validateProtocol(protocol: string): void {
    if (!/^[a-z0-9][a-z0-9-]{1,63}$/i.test(protocol)) {
      throw new ValidationError([{ field: 'protocol', code: 'INVALID', message: 'invalid protocol' }])
    }
  }

  private normalizeBaseUrl(value: string): string {
    let url: URL
    try {
      url = new URL(value)
    } catch {
      throw new BusinessError(ProviderCodes.INVALID_URL, { baseUrl: value })
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new BusinessError(ProviderCodes.INVALID_URL, { baseUrl: value })
    }
    try {
      assertSafeOutboundUrl(url.toString(), { allowPrivate: privateOutboundAllowed() })
    } catch (error) {
      throw new BusinessError(ProviderCodes.INVALID_URL, {
        baseUrl: value,
        reason: error instanceof OutboundUrlError ? error.reason : 'blocked outbound URL'
      })
    }
    url.username = ''
    url.password = ''
    return url.toString().replace(/\/$/, '')
  }
}
