import { Decimal } from 'decimal.js'
import type { DatabaseService } from '@comlino/core/database'
import type { RequestLogModel } from '../domain/model/request-log.model.js'
import { MetricAggregateService } from './metric-aggregate.service.js'
import { RequestLogService } from './request-log.service.js'

export type RollupBucket = 'MINUTE' | 'HOUR' | 'DAY'

export interface RollupWindowInput {
  bucket: RollupBucket
  bucketStart: Date
}

export interface RollupWindowResult {
  bucket: RollupBucket
  bucketStart: string
  bucketEnd: string
  requests: number
  aggregates: number
}

export interface RollupRecentInput {
  bucket?: RollupBucket
  at?: Date
  lookbackBuckets?: number
}

const BUCKET_MS: Record<RollupBucket, number> = {
  MINUTE: 60_000,
  HOUR: 3_600_000,
  DAY: 86_400_000
}

export function normalizeBucketStart(bucket: RollupBucket, at: Date): Date {
  const size = BUCKET_MS[bucket]
  return new Date(Math.floor(at.getTime() / size) * size)
}

function percentile(values: number[], ratio: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1))] ?? 0
}

function summarize(logs: RequestLogModel[]): Record<string, unknown> {
  const requests = logs.length
  const success = logs.filter((log) => log.status === 'SUCCESS').length
  const failover = logs.filter((log) => log.failover).length
  const latencies = logs.map((log) => log.latencyMs ?? 0)
  const ttfts = logs.map((log) => log.ttftMs).filter((value): value is number => typeof value === 'number')
  const totalTokens = logs.reduce((sum, log) => sum + log.totalTokens, 0)
  const inputTokens = logs.reduce((sum, log) => sum + log.inputTokens, 0)
  const outputTokens = logs.reduce((sum, log) => sum + log.outputTokens, 0)
  let cost = new Decimal(0)
  let billed = new Decimal(0)
  for (const log of logs) {
    if (log.cost) cost = cost.plus(log.cost)
    if (log.billed) billed = billed.plus(log.billed)
  }
  return {
    requests,
    success,
    errors: requests - success,
    failovers: failover,
    inputTokens,
    outputTokens,
    totalTokens,
    cost: cost.toString(),
    billed: billed.toString(),
    avgLatencyMs: requests === 0 ? 0 : Math.round(latencies.reduce((sum, value) => sum + value, 0) / requests),
    p95LatencyMs: Math.round(percentile(latencies, 0.95)),
    avgTtftMs: ttfts.length === 0 ? 0 : Math.round(ttfts.reduce((sum, value) => sum + value, 0) / ttfts.length)
  }
}

/** Deterministic request-log rollups into nm_metric_aggregate (TOTAL/ROUTE/MODEL/CLIENT/PROVIDER). */
export class RollupService {
  private readonly logs: RequestLogService
  private readonly aggregates: MetricAggregateService

  constructor(db: DatabaseService) {
    this.logs = new RequestLogService(db)
    this.aggregates = new MetricAggregateService(db)
  }

  async rollupWindow(input: RollupWindowInput): Promise<RollupWindowResult> {
    const size = BUCKET_MS[input.bucket]
    const start = normalizeBucketStart(input.bucket, input.bucketStart)
    const end = new Date(start.getTime() + size)
    const windowLogs = await this.logs.listAll({ from: start, to: new Date(end.getTime() - 1) })
    const groups = new Map<string, { dimensionType: string; dimensionKey: string; logs: RequestLogModel[] }>()
    const add = (dimensionType: string, dimensionKey: string | null, log: RequestLogModel): void => {
      if (dimensionKey === null || dimensionKey === '') return
      const key = `${dimensionType}:${dimensionKey}`
      const group = groups.get(key) ?? { dimensionType, dimensionKey, logs: [] }
      group.logs.push(log)
      groups.set(key, group)
    }
    for (const log of windowLogs) {
      add('TOTAL', 'all', log)
      add('ROUTE', log.routeCode, log)
      add('MODEL', log.modelFamily, log)
      add('CLIENT', log.clientId, log)
      add('PROVIDER', log.providerId, log)
    }
    let aggregates = 0
    for (const group of groups.values()) {
      await this.aggregates.upsert({
        bucket: input.bucket,
        bucketStart: start,
        dimensionType: group.dimensionType,
        dimensionKey: group.dimensionKey,
        metrics: summarize(group.logs)
      })
      aggregates += 1
    }
    return {
      bucket: input.bucket,
      bucketStart: start.toISOString(),
      bucketEnd: end.toISOString(),
      requests: windowLogs.length,
      aggregates
    }
  }

  async rollupRecent(input: RollupRecentInput = {}): Promise<RollupWindowResult[]> {
    const bucket = input.bucket ?? 'MINUTE'
    const size = BUCKET_MS[bucket]
    const at = input.at ?? new Date()
    const lookback = Math.max(1, input.lookbackBuckets ?? 1)
    const current = normalizeBucketStart(bucket, at)
    const results: RollupWindowResult[] = []
    for (let index = lookback; index >= 1; index -= 1) {
      const bucketStart = new Date(current.getTime() - index * size)
      results.push(await this.rollupWindow({ bucket, bucketStart }))
    }
    return results
  }
}
