import { NotFoundError, ValidationError } from '@comlino/base'
import type { DatabaseService } from '@comlino/core/database'
import { OpsCodes } from '../../shared/domain/status/nexmux.status.js'
import {
  toRequestLogModel,
  type RequestLogInput,
  type RequestLogModel
} from '../domain/model/request-log.model.js'
import {
  RequestLogRepository,
  type RequestLogFilter
} from '../repository/request-log.repository.js'

export interface RequestLogPageQuery extends Omit<RequestLogFilter, 'limit' | 'offset'> {
  page?: number
  pageSize?: number
}

/** Request log write/upsert and query service (request_id is idempotent). */
export class RequestLogService {
  private readonly repo: RequestLogRepository

  constructor(db: DatabaseService) {
    this.repo = new RequestLogRepository(db)
  }

  async record(input: RequestLogInput): Promise<RequestLogModel> {
    if (!input.requestId || input.requestId.trim() === '') {
      throw new ValidationError([{ field: 'requestId', code: 'REQUIRED', message: 'requestId is required' }])
    }
    const payload = buildPayload(input)
    const existing = await this.repo.findByRequestId(input.requestId)
    if (existing) {
      const { requestId: _requestId, ...updatePayload } = payload
      const updated = await this.repo.update(existing.requestLogId, updatePayload)
      return toRequestLogModel(updated)
    }
    return toRequestLogModel(await this.repo.create(payload))
  }

  async getByIdOrRequestId(id: string): Promise<RequestLogModel> {
    try {
      return toRequestLogModel(await this.repo.findById(id))
    } catch {
      const found = await this.repo.findByRequestId(id)
      if (!found) throw new NotFoundError(OpsCodes.REQUEST_LOG_NOT_FOUND, { id })
      return toRequestLogModel(found)
    }
  }

  async query(filter: RequestLogPageQuery = {}): Promise<{ items: RequestLogModel[]; total: number; page: number; pageSize: number }> {
    const page = Math.max(1, Math.floor(filter.page ?? 1))
    const pageSize = Math.min(200, Math.max(1, Math.floor(filter.pageSize ?? 20)))
    const { items, total } = await this.repo.list({
      ...filter,
      limit: pageSize,
      offset: (page - 1) * pageSize
    })
    return { items: items.map(toRequestLogModel), total, page, pageSize }
  }

  async listAll(filter: Omit<RequestLogFilter, 'limit' | 'offset'> = {}): Promise<RequestLogModel[]> {
    const { items } = await this.repo.list({ ...filter, order: 'asc' })
    return items.map(toRequestLogModel)
  }

  count(): Promise<number> {
    return this.repo.countAll()
  }

  async removeOlderThan(cutoff: Date): Promise<number> {
    const { items } = await this.repo.list({ to: cutoff, order: 'asc' })
    let removed = 0
    for (const row of items) {
      if (new Date(row.requestedAt).getTime() >= cutoff.getTime()) continue
      if (await this.repo.deleteById(row.requestLogId)) removed += 1
    }
    return removed
  }
}

function buildPayload(input: RequestLogInput): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    requestId: input.requestId,
    traceId: input.traceId ?? null,
    source: input.source ?? 'GATEWAY',
    clientId: input.clientId ?? null,
    appKeyId: input.appKeyId ?? null,
    routeId: input.routeId ?? null,
    routeCode: input.routeCode ?? null,
    providerModelId: input.providerModelId ?? null,
    modelFamily: input.modelFamily ?? null,
    providerId: input.providerId ?? null,
    protocolIn: input.protocolIn ?? null,
    protocolOut: input.protocolOut ?? null,
    operation: input.operation ?? null,
    stream: input.stream ?? false,
    status: input.status ?? 'SUCCESS',
    httpStatus: input.httpStatus ?? null,
    errorCode: input.errorCode ?? null,
    errorType: input.errorType ?? null,
    latencyMs: input.latencyMs ?? null,
    ttftMs: input.ttftMs ?? null,
    attempts: input.attempts ?? 1,
    failover: input.failover ?? false,
    inputTokens: input.inputTokens ?? 0,
    outputTokens: input.outputTokens ?? 0,
    totalTokens: input.totalTokens ?? (input.inputTokens ?? 0) + (input.outputTokens ?? 0),
    cost: input.cost ?? null,
    billed: input.billed ?? null,
    currency: input.currency ?? null,
    priced: input.priced ?? false,
    requestedAt: input.requestedAt ?? new Date(),
    completedAt: input.completedAt ?? null,
    sessionId: input.sessionId ?? null,
    agent: input.agent ?? null,
    project: input.project ?? null,
    subjectJson: input.subjectJson ?? null,
    usageJson: input.usageJson ?? null,
    costJson: input.costJson ?? null,
    traceJson: input.traceJson ?? null,
    metaJson: input.metaJson ?? null,
    detailRefJson: input.detailRefJson ?? null
  }
  for (const key of Object.keys(payload)) {
    if (payload[key] === undefined) payload[key] = null
  }
  return payload
}
