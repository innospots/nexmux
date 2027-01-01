import type { DatabaseService } from '@comlino/core/database'
import { ProviderModelRepository, ProviderRepository } from '../../provider/repository/provider.repository.js'

export interface ModelCatalogProviderEntry {
  providerCode: string
  providerName: string
  providerModelId: string
  upstreamModelId: string
  enabled: boolean
  contextWindow: number | null
  maxOutput: number | null
  costPriceBookCode: string | null
  costRate: string | null
}

export interface ModelCatalogEntry {
  modelFamily: string
  displayName: string
  providers: ModelCatalogProviderEntry[]
  providerCount: number
  enabledCount: number
  maxContextWindow: number | null
}

export interface ModelCatalogQuery {
  keyword?: string
  providerCode?: string
  enabledOnly?: boolean
}

/** Read-only ModelCatalog aggregated from nm_provider_model by model_family. */
export class ModelCatalogService {
  private readonly providers: ProviderRepository
  private readonly models: ProviderModelRepository

  constructor(db: DatabaseService, actorId = 'system') {
    this.providers = new ProviderRepository(db, actorId)
    this.models = new ProviderModelRepository(db)
  }

  async list(query: ModelCatalogQuery = {}): Promise<ModelCatalogEntry[]> {
    const providerRows = await this.providers.findAll()
    const providerMap = new Map(providerRows.map((row) => [row.providerId, row]))
    const models = await this.models.findAll()
    const keyword = query.keyword?.trim().toLowerCase()
    const groups = new Map<string, ModelCatalogEntry>()
    for (const model of models) {
      const provider = providerMap.get(model.providerId)
      if (!provider) continue
      if (query.providerCode && provider.code !== query.providerCode) continue
      if (query.enabledOnly && !model.enabled) continue
      if (keyword && !model.modelFamily.toLowerCase().includes(keyword)) continue
      const entry = groups.get(model.modelFamily) ?? {
        modelFamily: model.modelFamily,
        displayName: model.modelFamily,
        providers: [],
        providerCount: 0,
        enabledCount: 0,
        maxContextWindow: null
      }
      entry.providers.push({
        providerCode: provider.code,
        providerName: provider.name,
        providerModelId: model.providerModelId,
        upstreamModelId: model.upstreamModelId,
        enabled: model.enabled,
        contextWindow: model.contextWindow ?? null,
        maxOutput: model.maxOutput ?? null,
        costPriceBookCode: model.costPriceBookCode ?? null,
        costRate: model.costRate ?? null
      })
      entry.providerCount = entry.providers.length
      entry.enabledCount = entry.providers.filter((item) => item.enabled).length
      entry.maxContextWindow = Math.max(entry.maxContextWindow ?? 0, model.contextWindow ?? 0) || null
      if (model.displayName && entry.displayName === model.modelFamily) entry.displayName = model.displayName
      groups.set(model.modelFamily, entry)
    }
    return [...groups.values()].sort((left, right) => left.modelFamily.localeCompare(right.modelFamily))
  }

  async getByFamily(modelFamily: string): Promise<ModelCatalogEntry | null> {
    const entries = await this.list({ keyword: modelFamily })
    return entries.find((entry) => entry.modelFamily === modelFamily) ?? null
  }
}
