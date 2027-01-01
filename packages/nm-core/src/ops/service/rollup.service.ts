import { Decimal } from 'decimal.js'
import type { DatabaseService } from '@comlino/core/database'
import type { RequestLogModel } from '../domain/model/request-log.model.js'
import { MetricAggregateService } from './metric-aggregate.service.js'
import { RequestLogService } from './request-log.service.js'

export type RollupBucket = 'MINUTE' | 'HOUR' | 'DAY'

export const ROLLUP_DIMENSION_TYPES = ['TOTAL', 'ROUTE', 'MODEL', 'CLIENT', 'PROVIDER', 'MODEL_PROVIDER'] as const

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

export interface RollupRangeInput {
  bucket: RollupBucket
  from: Date
  to: Date
  dimensionType?: string
}

const BUCKET_MS: Record<RollupBucket, number> = {
  MINUTE: 60_000,
  HOUR: 3_600_000,
  DAY: 86_400_000
}

const MAX_BACKFILL_WINDOWS = 5_000

export function normalizeBucketStart(bucket: RollupBucket, at: Date): Date {
  const size = BUCKET_MS[bucket]
  return new Date(Math.floor(at.getTime() / size) * size)
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function percentile(values: number[], ratio: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1))] ?? 0
}

interface LogLabels {
  modelKey: string
  modelName: string
  providerKey: string
  providerName: string
  clientKey: string
  clientName: string
  routeKey: string
  routeName: string
}

function labelsOf(log: RequestLogModel): LogLabels {
  const subject = asRecord(log.subject)
  const resolved = asRecord(subject.resolvedProviderModel)
  const modelKey = (log.modelFamily ?? text(subject.modelFamily) ?? log.providerModelId) || 'unknown'
  const providerKey = text(subject.providerCode) || text(resolved.providerCode) || log.providerId || 'unknown'
  const clientKey = text(subject.clientCode) || log.clientId || 'unknown'
  return {
    modelKey,
    modelName: text(subject.displayName) || text(resolved.displayName) || modelKey,
    providerKey,
    providerName: text(subject.providerName) || text(resolved.providerName) || providerKey,
    clientKey,
    clientName: text(subject.clientName) || text(subject.clientCode) || log.clientId || '',
    routeKey: log.routeCode || '',
    routeName: text(subject.routeName) || log.routeCode || ''
  }
}

/** Aggregate metrics stored in `nm_metric_aggregate.metrics_json` (schemaVersion 2). */
function summarize(logs: RequestLogModel[]): Record<string, unknown> {
  const requests = logs.length
  const success = logs.filter((log) => log.status === 'SUCCESS').length
  const failover = logs.filter((log) => log.failover).length
  const latencies = logs.map((log) => log.latencyMs).filter((value): value is number => typeof value === 'number')
  const ttfts = logs.map((log) => log.ttftMs).filter((value): value is number => typeof value === 'number')
  let inputTokens = 0
  let outputTokens = 0
  let totalTokens = 0
  let cacheReadTokens = 0
  let latencySum = 0
  let ttftSum = 0
  let attempts = 0
  let latenciesUpstream = 0
  let upstreamCount = 0
  let cost = new Decimal(0)
  let standard = new Decimal(0)
  let billed = new Decimal(0)
  const appKeys = new Set<string>()
  for (const log of logs) {
    inputTokens += log.inputTokens
    outputTokens += log.outputTokens
    totalTokens += log.totalTokens
    cacheReadTokens += Number(asRecord(log.usage).cacheReadTokens ?? 0)
    if (typeof log.latencyMs === 'number') latencySum += log.latencyMs
    if (typeof log.ttftMs === 'number') ttftSum += log.ttftMs
    attempts += log.attempts
    if (log.cost) cost = cost.plus(log.cost)
    const costDetail = asRecord(log.costDetail)
    standard = standard.plus(costDetail.standardCost !== undefined && costDetail.standardCost !== null ? String(costDetail.standardCost) : log.cost ?? 0)
    if (log.billed) billed = billed.plus(log.billed)
    if (log.appKeyId) appKeys.add(log.appKeyId)
    const traceAttempts = asRecord(log.trace).attempts
    if (Array.isArray(traceAttempts)) {
      for (const item of traceAttempts) {
        const row = asRecord(item)
        if (typeof row.latencyMs === 'number') {
          latenciesUpstream += row.latencyMs
          upstreamCount += 1
        }
      }
    }
  }
  return {
    schemaVersion: 2,
    requests,
    success,
    errors: requests - success,
    failovers: failover,
    inputTokens,
    outputTokens,
    totalTokens,
    cacheReadTokens,
    cost: cost.toString(),
    standard: standard.toString(),
    billed: billed.toString(),
    latencySum,
    latencyCount: latencies.length,
    avgLatencyMs: requests === 0 ? 0 : Math.round(latencies.reduce((sum, value) => sum + value, 0) / Math.max(1, latencies.length)),
    p95LatencyMs: Math.round(percentile(latencies, 0.95)),
    ttftSum,
    ttftCount: ttfts.length,
    avgTtftMs: ttfts.length === 0 ? 0 : Math.round(ttfts.reduce((sum, value) => sum + value, 0) / ttfts.length),
    attempts,
    latenciesUpstream,
    upstreamCount,
    appKeys: [...appKeys]
  }
}

/** Deterministic request-log rollups into nm_metric_aggregate (TOTAL/ROUTE/MODEL/CLIENT/PROVIDER/MODEL_PROVIDER). */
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
    const groups = new Map<
      string,
      { dimensionType: string; dimensionKey: string; labels: Record<string, string>; logs: RequestLogModel[] }
    >()
    const add = (
      dimensionType: string,
      dimensionKey: string,
      labels: Record<string, string>,
      log: RequestLogModel
    ): void => {
      if (dimensionKey === '') return
      const key = `${dimensionType}:${dimensionKey}`
      const group = groups.get(key) ?? { dimensionType, dimensionKey, labels, logs: [] }
      group.logs.push(log)
      groups.set(key, group)
    }
    for (const log of windowLogs) {
      const labels = labelsOf(log)
      add('TOTAL', 'all', {}, log)
      add('ROUTE', labels.routeKey, { name: labels.routeName }, log)
      add('MODEL', labels.modelKey, { name: labels.modelName, route: log.routeCode ?? '' }, log)
      add('CLIENT', labels.clientKey, { name: labels.clientName, code: labels.clientKey }, log)
      add('PROVIDER', labels.providerKey, { name: labels.providerName }, log)
      add(
        'MODEL_PROVIDER',
        `${labels.modelKey}@${labels.providerKey}`,
        {
          modelKey: labels.modelKey,
          modelName: labels.modelName,
          providerKey: labels.providerKey,
          providerName: labels.providerName
        },
        log
      )
    }
    let aggregates = 0
    if (groups.size === 0) {
      // Persist an empty TOTAL marker so missing-window checks can distinguish "rolled up empty" from "never rolled up".
      await this.aggregates.upsert({
        bucket: input.bucket,
        bucketStart: start,
        dimensionType: 'TOTAL',
        dimensionKey: 'all',
        metrics: { ...summarize([]), labels: {} }
      })
      aggregates = 1
    }
    for (const group of groups.values()) {
      await this.aggregates.upsert({
        bucket: input.bucket,
        bucketStart: start,
        dimensionType: group.dimensionType,
        dimensionKey: group.dimensionKey,
        metrics: { ...summarize(group.logs), labels: group.labels }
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

  /** Roll every bucket overlapping [from, to] (idempotent upsert). */
  async rollupRange(input: RollupRangeInput): Promise<RollupWindowResult[]> {
    const size = BUCKET_MS[input.bucket]
    const first = normalizeBucketStart(input.bucket, input.from).getTime()
    const last = normalizeBucketStart(input.bucket, input.to).getTime()
    const count = Math.floor((last - first) / size) + 1
    if (count > MAX_BACKFILL_WINDOWS) {
      throw new Error(`Refusing to roll up ${count} ${input.bucket} windows; narrow the range`)
    }
    const results: RollupWindowResult[] = []
    for (let time = first; time <= last; time += size) {
      results.push(await this.rollupWindow({ bucket: input.bucket, bucketStart: new Date(time) }))
    }
    return results
  }

  /** Buckets in [from, to] that have no aggregate marker for the requested dimension (default TOTAL). */
  async missingBuckets(input: RollupRangeInput): Promise<Date[]> {
    const size = BUCKET_MS[input.bucket]
    const first = normalizeBucketStart(input.bucket, input.from)
    const last = normalizeBucketStart(input.bucket, input.to)
    const rows = await this.aggregates.list({
      bucket: input.bucket,
      dimensionType: input.dimensionType ?? 'TOTAL',
      from: first,
      to: last
    })
    const covered = new Set(rows.map((row) => new Date(row.bucketStart).getTime()))
    const missing: Date[] = []
    for (let time = first.getTime(); time <= last.getTime(); time += size) {
      if (!covered.has(time)) missing.push(new Date(time))
    }
    return missing
  }

  /** On-demand/compensation backfill: recompute only windows missing an aggregate marker. */
  async backfillMissing(input: RollupRangeInput): Promise<RollupWindowResult[]> {
    const missing = await this.missingBuckets(input)
    const results: RollupWindowResult[] = []
    for (const bucketStart of missing) {
      results.push(await this.rollupWindow({ bucket: input.bucket, bucketStart }))
    }
    return results
  }
}
