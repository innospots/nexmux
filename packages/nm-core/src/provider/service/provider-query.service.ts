import { NotFoundError } from '@comlino/base'
import type { DatabaseService } from '@comlino/core/database'
import { ProviderCodes } from '../../shared/domain/status/nexmux.status.js'
import {
  toProviderModel,
  toProviderModelView,
  type ProviderModel,
  type ProviderModelView
} from '../domain/model/provider.model.js'
import {
  ProviderModelRepository,
  ProviderRepository
} from '../repository/provider.repository.js'

export interface ProviderListQuery {
  keyword?: string
  status?: string
  category?: string
  page?: number
  pageSize?: number
}

export interface ProviderListResult {
  items: ProviderModel[]
  total: number
  page: number
  pageSize: number
  counts: {
    all: number
    enabled: number
    disabled: number
    byStatus: Record<string, number>
  }
}

export interface ProviderDetail extends ProviderModel {
  models: ProviderModelView[]
}

/** Read-side provider queries; returns immutable transport-neutral models. */
export class ProviderQueryService {
  private readonly providers: ProviderRepository
  private readonly models: ProviderModelRepository

  constructor(db: DatabaseService, actorId = 'system') {
    this.providers = new ProviderRepository(db, actorId)
    this.models = new ProviderModelRepository(db)
  }

  async list(query: ProviderListQuery = {}): Promise<ProviderListResult> {
    const all = await this.providers.findAll()
    const keyword = query.keyword?.trim().toLowerCase()
    const status = query.status?.trim().toLowerCase()
    const filtered = all.filter((row) => {
      if (query.category && row.category !== query.category) return false
      if (status && status !== 'all' && !matchesStatus(row.status, row.keyStatus, status)) return false
      if (!keyword) return true
      return row.code.toLowerCase().includes(keyword) || row.name.toLowerCase().includes(keyword)
    })
    const page = Math.max(1, query.page ?? 1)
    const pageSize = Math.min(200, Math.max(1, query.pageSize ?? 20))
    const start = (page - 1) * pageSize
    const byStatus: Record<string, number> = {}
    for (const row of all) byStatus[row.status] = (byStatus[row.status] ?? 0) + 1
    return {
      items: filtered.slice(start, start + pageSize).map(toProviderModel),
      total: filtered.length,
      page,
      pageSize,
      counts: {
        all: all.length,
        enabled: byStatus.ENABLED ?? 0,
        disabled: byStatus.DISABLED ?? 0,
        byStatus
      }
    }
  }

  async getByCode(code: string): Promise<ProviderModel> {
    const entity = await this.providers.findByCode(code)
    if (!entity) throw new NotFoundError(ProviderCodes.NOT_FOUND, { code })
    return toProviderModel(entity)
  }

  async getDetail(code: string): Promise<ProviderDetail> {
    const entity = await this.providers.findByCode(code)
    if (!entity) throw new NotFoundError(ProviderCodes.NOT_FOUND, { code })
    const models = await this.models.findByProvider(entity.providerId)
    return { ...toProviderModel(entity), models: models.map(toProviderModelView) }
  }
}

function matchesStatus(providerStatus: string, keyStatus: string, filter: string): boolean {
  if (filter === 'pending') return keyStatus === 'pending'
  if (filter === 'none') return keyStatus === 'none' || keyStatus === 'invalid'
  return providerStatus.toLowerCase() === filter
}
