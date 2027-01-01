import { BusinessError, NotFoundError, ValidationError } from '@comlino/base'
import type { DatabaseService } from '@comlino/core/database'
import { PricingService } from '../../pricing/service/pricing.service.js'
import { RouteRepository } from '../../route/repository/route.repository.js'
import { ProviderCodes } from '../../shared/domain/status/nexmux.status.js'
import type { RouteConfig } from '../../route/domain/model/route.model.js'
import { toProviderModelView, type ProviderModelView } from '../domain/model/provider.model.js'
import { ProviderModelRepository, ProviderRepository } from '../repository/provider.repository.js'

export interface UpsertProviderModelInput {
  upstreamModelId?: string
  modelFamily?: string
  displayName?: string | null
  series?: string | null
  contextWindow?: number | null
  maxOutput?: number | null
  enabled?: boolean
  config?: Record<string, unknown> | null
  costPriceBookCode?: string | null
  costRate?: string | null
}

/** Provider model catalog management with route-reference checks. */
export class ProviderModelService {
  private readonly providers: ProviderRepository
  private readonly models: ProviderModelRepository
  private readonly routes: RouteRepository
  private readonly pricing: PricingService

  constructor(db: DatabaseService, actorId = 'system') {
    this.providers = new ProviderRepository(db, actorId)
    this.models = new ProviderModelRepository(db)
    this.routes = new RouteRepository(db, actorId)
    this.pricing = new PricingService(db, actorId)
  }

  async listByProvider(providerCode: string): Promise<ProviderModelView[]> {
    const provider = await this.requireProvider(providerCode)
    const rows = await this.models.findByProvider(provider.providerId)
    return rows.map(toProviderModelView)
  }

  async add(providerCode: string, input: UpsertProviderModelInput): Promise<ProviderModelView> {
    const provider = await this.requireProvider(providerCode)
    const upstreamModelId = this.requireText(input.upstreamModelId, 'upstreamModelId')
    const modelFamily = this.requireText(input.modelFamily, 'modelFamily')
    const existing = await this.models.findByProviderAndUpstream(provider.providerId, upstreamModelId)
    if (existing) throw new BusinessError(ProviderCodes.MODEL_EXISTS, { providerCode, upstreamModelId })
    await this.validateCostBook(input.costPriceBookCode)
    const entity = await this.models.create({
      providerId: provider.providerId,
      upstreamModelId,
      modelFamily,
      displayName: input.displayName ?? upstreamModelId,
      series: input.series ?? null,
      contextWindow: input.contextWindow ?? null,
      maxOutput: input.maxOutput ?? null,
      enabled: input.enabled ?? true,
      isCustom: true,
      syncedAt: new Date(),
      configJson: input.config ?? null,
      costPriceBookCode: input.costPriceBookCode ?? null,
      costRate: input.costRate ?? null
    })
    return toProviderModelView(entity)
  }

  async update(
    providerCode: string,
    providerModelId: string,
    input: UpsertProviderModelInput
  ): Promise<ProviderModelView> {
    const provider = await this.requireProvider(providerCode)
    const model = await this.requireModel(provider.providerId, providerModelId)
    await this.validateCostBook(input.costPriceBookCode)
    const updated = await this.models.update(model.providerModelId, this.buildUpdate(input))
    return toProviderModelView(updated)
  }

  async setEnabled(providerCode: string, providerModelId: string, enabled: boolean): Promise<ProviderModelView> {
    const provider = await this.requireProvider(providerCode)
    const model = await this.requireModel(provider.providerId, providerModelId)
    if (!enabled && (await this.isReferencedByRoute(model.providerModelId))) {
      throw new BusinessError(ProviderCodes.MODEL_IN_USE, { providerModelId })
    }
    const updated = await this.models.update(model.providerModelId, { enabled })
    return toProviderModelView(updated)
  }

  async delete(providerCode: string, providerModelId: string): Promise<void> {
    const provider = await this.requireProvider(providerCode)
    const model = await this.requireModel(provider.providerId, providerModelId)
    if (await this.isReferencedByRoute(model.providerModelId)) {
      throw new BusinessError(ProviderCodes.MODEL_IN_USE, { providerModelId })
    }
    await this.models.delete(model.providerModelId)
  }

  private buildUpdate(input: UpsertProviderModelInput): Record<string, unknown> {
    const data: Record<string, unknown> = {}
    const map: Array<[keyof UpsertProviderModelInput, string]> = [
      ['modelFamily', 'modelFamily'],
      ['displayName', 'displayName'],
      ['series', 'series'],
      ['contextWindow', 'contextWindow'],
      ['maxOutput', 'maxOutput'],
      ['config', 'configJson'],
      ['costPriceBookCode', 'costPriceBookCode'],
      ['costRate', 'costRate']
    ]
    for (const [inputKey, entityKey] of map) {
      if (input[inputKey] !== undefined) data[entityKey] = input[inputKey]
    }
    return data
  }

  private async requireProvider(code: string) {
    const provider = await this.providers.findByCode(code)
    if (!provider) throw new NotFoundError(ProviderCodes.NOT_FOUND, { code })
    return provider
  }

  private async requireModel(providerId: string, providerModelId: string) {
    const model = await this.models.findById(providerModelId)
    if (model.providerId !== providerId) {
      throw new NotFoundError(ProviderCodes.MODEL_NOT_FOUND, { providerModelId })
    }
    return model
  }

  private requireText(value: string | undefined, field: string): string {
    if (!value || value.trim().length === 0 || value.length > 256) {
      throw new ValidationError([{ field, code: 'INVALID', message: `${field} is required` }])
    }
    return value.trim()
  }

  private async validateCostBook(code: string | null | undefined): Promise<void> {
    if (!code) return
    const exists = await this.pricing.hasPriceBook('MODEL_GATEWAY', 'COST', code)
    if (!exists) throw new BusinessError(ProviderCodes.INVALID_CONFIG, { field: 'costPriceBookCode', code })
  }

  private async isReferencedByRoute(providerModelId: string): Promise<boolean> {
    const routes = await this.routes.findAll()
    return routes.some((route) => {
      const config = route.configJson as unknown as RouteConfig | null
      return (config?.members ?? []).some((member) => member.providerModelId === providerModelId)
    })
  }
}
