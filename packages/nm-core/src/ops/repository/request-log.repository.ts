import type { FilterQuery } from '@mikro-orm/core'
import { type DataRepository, type DatabaseService } from '@comlino/core/database'
import { RequestLogEntity } from '../domain/entity/request-log.entity.js'

const CREATABLE = [
  'requestId', 'traceId', 'source', 'clientId', 'appKeyId', 'routeId', 'routeCode',
  'providerModelId', 'modelFamily', 'providerId', 'protocolIn', 'protocolOut', 'operation',
  'stream', 'status', 'httpStatus', 'errorCode', 'errorType', 'latencyMs', 'ttftMs',
  'attempts', 'failover', 'inputTokens', 'outputTokens', 'totalTokens', 'cost', 'billed',
  'currency', 'priced', 'requestedAt', 'completedAt', 'sessionId', 'agent', 'project',
  'subjectJson', 'usageJson', 'costJson', 'traceJson', 'metaJson', 'detailRefJson'
] as const

const UPDATABLE = CREATABLE.filter((field) => field !== 'requestId') as unknown as string[]

export interface RequestLogFilter {
  from?: Date
  to?: Date
  status?: string
  statuses?: string[]
  excludeStatus?: string
  routeCode?: string
  providerId?: string
  providerModelId?: string
  modelFamily?: string
  clientId?: string
  limit?: number
  offset?: number
  order?: 'asc' | 'desc'
}

/** Global repository for nm_request_log (idempotent by requestId). */
export class RequestLogRepository {
  private readonly repo: DataRepository<RequestLogEntity>

  constructor(db: DatabaseService) {
    this.repo = db.globalRepository(RequestLogEntity, {
      idField: 'requestLogId',
      creatableFields: [...CREATABLE],
      updatableFields: [...UPDATABLE],
      allowedSorts: ['requestedAt', 'createdAt', 'requestId']
    })
  }

  findById(requestLogId: string): Promise<RequestLogEntity> {
    return this.repo.findById(requestLogId)
  }

  findByRequestId(requestId: string): Promise<RequestLogEntity | null> {
    return this.repo.findOne({ requestId })
  }

  async list(filter: RequestLogFilter = {}): Promise<{ items: RequestLogEntity[]; total: number }> {
    const where: Record<string, unknown> = {}
    if (filter.status) where.status = filter.status
    if (filter.statuses !== undefined && filter.statuses.length > 0) where.status = { $in: filter.statuses }
    if (filter.excludeStatus) where.status = { $ne: filter.excludeStatus }
    if (filter.routeCode) where.routeCode = filter.routeCode
    if (filter.providerId) where.providerId = filter.providerId
    if (filter.providerModelId) where.providerModelId = filter.providerModelId
    if (filter.modelFamily) where.modelFamily = filter.modelFamily
    if (filter.clientId) where.clientId = filter.clientId
    if (filter.from || filter.to) {
      where.requestedAt = {
        ...(filter.from ? { $gte: filter.from } : {}),
        ...(filter.to ? { $lte: filter.to } : {})
      }
    }
    const orderBy = { requestedAt: filter.order ?? 'desc' }
    const [items, total] = await Promise.all([
      this.repo.find(where as FilterQuery<RequestLogEntity>, {
        orderBy,
        ...(filter.limit !== undefined ? { limit: filter.limit } : {}),
        ...(filter.offset !== undefined ? { offset: filter.offset } : {})
      }),
      this.repo.count(where as FilterQuery<RequestLogEntity>)
    ])
    return { items, total }
  }

  countAll(): Promise<number> {
    return this.repo.count({})
  }

  create(data: Record<string, unknown>): Promise<RequestLogEntity> {
    return this.repo.create(data)
  }

  update(requestLogId: string, data: Record<string, unknown>): Promise<RequestLogEntity> {
    return this.repo.update(requestLogId, data)
  }

  async deleteById(requestLogId: string): Promise<boolean> {
    return this.repo.delete(requestLogId)
  }
}
