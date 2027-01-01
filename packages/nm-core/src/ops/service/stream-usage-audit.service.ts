import type { DatabaseService } from '@comlino/core/database'
import type { RequestLogModel } from '../domain/model/request-log.model.js'
import { RequestLogService } from './request-log.service.js'

export interface StreamUsageAuditInput {
  from?: Date
  to?: Date
  now?: Date
  maxSamples?: number
}

export interface StreamUsageAuditResult {
  totalStreamRequests: number
  missingUsage: number
  estimatedUsage: number
  unpricedStreamRequests: number
  samples: string[]
  from: string | null
  to: string | null
  at: string
}

function usageSourceOf(log: RequestLogModel): string | null {
  const usage = log.usage as Record<string, unknown> | null
  const meta = log.meta as Record<string, unknown> | null
  const source = usage?.usageSource ?? meta?.usageSource
  return typeof source === 'string' ? source : null
}

/** Audit streaming request logs for missing or estimated usage before billing review. */
export class StreamUsageAuditService {
  private readonly logs: RequestLogService

  constructor(db: DatabaseService) {
    this.logs = new RequestLogService(db)
  }

  async run(input: StreamUsageAuditInput = {}): Promise<StreamUsageAuditResult> {
    const maxSamples = Math.min(200, Math.max(1, input.maxSamples ?? 20))
    const logs = await this.logs.listAll({
      ...(input.from !== undefined ? { from: input.from } : {}),
      ...(input.to !== undefined ? { to: input.to } : {})
    })
    const streaming = logs.filter((log) => log.stream)
    const missing = streaming.filter((log) => log.totalTokens <= 0)
    const estimated = streaming.filter((log) => usageSourceOf(log) === 'ESTIMATED')
    const unpriced = streaming.filter((log) => !log.priced)
    return {
      totalStreamRequests: streaming.length,
      missingUsage: missing.length,
      estimatedUsage: estimated.length,
      unpricedStreamRequests: unpriced.length,
      samples: missing.slice(0, maxSamples).map((log) => log.requestId),
      from: input.from?.toISOString() ?? null,
      to: input.to?.toISOString() ?? null,
      at: (input.now ?? new Date()).toISOString()
    }
  }
}
