import type { DatabaseService } from '@comlino/core/database'
import type { DetailLogStore } from './detail-log.store.js'
import { MetricAggregateService } from './metric-aggregate.service.js'
import { PluginInstanceService } from '../../plugin/service/plugin-instance.service.js'
import { LimitCounterService } from '../../runtime/service/limit-counter.service.js'
import { RequestLogService } from './request-log.service.js'

export interface DetailLogCleanupInput {
  detailRetentionDays?: number
  logRetentionDays?: number
  aggregateRetentionDays?: number
  now?: Date
}

export interface DetailLogCleanupResult {
  detailsRemoved: number
  requestLogsRemoved: number
  aggregatesRemoved: number
  limitCountersRemoved: number
  pendingAuthCleared: number
  detailCutoff: string
  logCutoff: string
  aggregateCutoff: string
}

/** Scheduled maintenance: prune local detail logs, request logs and metric buckets. */
export class DetailLogCleanupService {
  constructor(
    private readonly db: DatabaseService,
    private readonly store: DetailLogStore
  ) {}

  async run(input: DetailLogCleanupInput = {}): Promise<DetailLogCleanupResult> {
    const now = input.now ?? new Date()
    const detailRetentionDays = input.detailRetentionDays ?? 7
    const logRetentionDays = input.logRetentionDays ?? 30
    const aggregateRetentionDays = input.aggregateRetentionDays ?? 90
    const detailCutoff = new Date(now.getTime() - Math.max(0, detailRetentionDays) * 86_400_000)
    const logCutoff = new Date(now.getTime() - Math.max(0, logRetentionDays) * 86_400_000)
    const aggregateCutoff = new Date(now.getTime() - Math.max(0, aggregateRetentionDays) * 86_400_000)
    const detail = await this.store.cleanup(detailRetentionDays, now)
    const requestLogsRemoved = await new RequestLogService(this.db).removeOlderThan(logCutoff)
    const aggregatesRemoved = await new MetricAggregateService(this.db).deleteOlderThan(aggregateCutoff)
    const limitCountersRemoved = await new LimitCounterService(this.db).cleanupExpired(now)
    const pendingAuthCleared = await new PluginInstanceService(this.db).cleanupExpiredPendingAuth(now)
    return {
      detailsRemoved: detail.removed,
      requestLogsRemoved,
      aggregatesRemoved,
      limitCountersRemoved,
      pendingAuthCleared,
      detailCutoff: detailCutoff.toISOString(),
      logCutoff: logCutoff.toISOString(),
      aggregateCutoff: aggregateCutoff.toISOString()
    }
  }
}
