import type { MetricAggregateModel, RequestLogModel } from '@nexmux/nm-core'
import type { ConsoleServices } from '../../runtime/console-runtime.js'
import type {
  AvailabilityResult,
  ClientUsageRow,
  DashboardData,
  ModelUsageRow,
  ProviderUsageRow,
  SessionUsageResult,
  UsageResult
} from '../domain/vo/stats.vo.js'
import { parseRange, type StatsDaySource, type StatsRange } from './stats-helpers.js'
import { buildDashboardFromDays } from './stats-dashboard.builder.js'
import { buildSessionUsage } from './stats-session.builder.js'
import { buildAvailabilityFromDays, buildUsageFromDays, daysFromLogs } from './stats-usage.builder.js'

const DAY_MS = 86_400_000

function previousRange(range: StatsRange): { from: Date; to: Date } {
  const length = range.to.getTime() - range.from.getTime() + 1
  return { from: new Date(range.from.getTime() - length), to: new Date(range.from.getTime() - 1) }
}

export interface StatsQueryOptions {
  now?: () => Date
  /** Process-local short cache TTL for aggregated reads (default 15s, 0 disables). */
  cacheTtlMs?: number
}

interface DayBucket {
  date: string
  start: Date
}

interface RangeSources {
  days: StatsDaySource[]
  errorLogs: RequestLogModel[]
}

/**
 * Aggregated dashboard/usage/availability statistics.
 *
 * Complete UTC days are read from `nm_metric_aggregate` DAY buckets, backfilling
 * missing windows on demand from request logs. Only the current (incomplete) day
 * is computed directly from `nm_request_log`.
 */
export class StatsQueryService {
  private readonly now: () => Date
  private readonly cacheTtlMs: number

  constructor(
    private readonly services: ConsoleServices,
    options: StatsQueryOptions = {}
  ) {
    this.now = options.now ?? (() => new Date())
    this.cacheTtlMs = options.cacheTtlMs ?? 15_000
  }

  private cached<T>(key: string, loader: () => Promise<T>): Promise<T> {
    const cache = this.services.cache
    if (cache === undefined || this.cacheTtlMs <= 0) return loader()
    return cache.getOrSet(key, this.cacheTtlMs, loader)
  }

  private dayBucketsOf(range: StatsRange): DayBucket[] {
    const buckets: DayBucket[] = []
    const start = Date.parse(`${range.start}T00:00:00Z`)
    for (let index = 0; index < range.days; index += 1) {
      const at = new Date(start + index * DAY_MS)
      buckets.push({ date: at.toISOString().slice(0, 10), start: at })
    }
    return buckets
  }

  private async errorLogsFor(range: StatsRange): Promise<RequestLogModel[]> {
    const page = await this.services.requestLog.query({
      from: range.from,
      to: range.to,
      excludeStatus: 'SUCCESS',
      order: 'desc',
      page: 1,
      pageSize: 50
    })
    return page.items
  }

  private async sourcesFor(range: StatsRange): Promise<RangeSources> {
    const nowMs = this.now().getTime()
    const buckets = this.dayBucketsOf(range)
    const complete = buckets.filter((bucket) => bucket.start.getTime() + DAY_MS <= nowMs)
    const partial = buckets.filter((bucket) => bucket.start.getTime() + DAY_MS > nowMs)
    const byDate = new Map<string, StatsDaySource>()

    if (complete.length > 0) {
      const firstStart = complete[0]!.start
      const lastStart = complete.at(-1)!.start
      let rows = await this.services.metricAggregate.list({ bucket: 'DAY', from: firstStart, to: lastStart })
      const covered = new Set(
        rows
          .filter((row) => row.dimensionType === 'TOTAL')
          .map((row) => new Date(row.bucketStart).toISOString().slice(0, 10))
      )
      const missing = complete.filter((bucket) => !covered.has(bucket.date))
      if (missing.length > 0) {
        for (const bucket of missing) {
          await this.services.rollup.rollupWindow({ bucket: 'DAY', bucketStart: bucket.start })
        }
        rows = await this.services.metricAggregate.list({ bucket: 'DAY', from: firstStart, to: lastStart })
      }
      const rowsByDate = new Map<string, MetricAggregateModel[]>()
      for (const row of rows) {
        const date = new Date(row.bucketStart).toISOString().slice(0, 10)
        const list = rowsByDate.get(date) ?? []
        list.push(row)
        rowsByDate.set(date, list)
      }
      for (const bucket of complete) {
        byDate.set(bucket.date, { date: bucket.date, rows: rowsByDate.get(bucket.date) ?? [], logs: [] })
      }
    }

    if (partial.length > 0) {
      const from = partial[0]!.start
      const logs = await this.services.requestLog.listAll({ from, to: range.to })
      const logsByDate = new Map<string, RequestLogModel[]>()
      for (const log of logs) {
        const date = log.requestedAt.slice(0, 10)
        const list = logsByDate.get(date) ?? []
        list.push(log)
        logsByDate.set(date, list)
      }
      for (const bucket of partial) {
        byDate.set(bucket.date, { date: bucket.date, rows: [], logs: logsByDate.get(bucket.date) ?? [] })
      }
    }

    const days = buckets.map((bucket) => byDate.get(bucket.date) ?? { date: bucket.date, rows: [], logs: [] })
    const errorLogs = await this.errorLogsFor(range)
    return { days, errorLogs }
  }

  private async logFallback(range: StatsRange): Promise<RangeSources> {
    const logs = await this.services.requestLog.listAll({ from: range.from, to: range.to })
    return {
      days: daysFromLogs(logs, range),
      errorLogs: logs
        .filter((log) => log.status !== 'SUCCESS')
        .sort((left, right) => right.requestedAt.localeCompare(left.requestedAt))
        .slice(0, 50)
    }
  }

  private async safeSources(range: StatsRange): Promise<RangeSources> {
    try {
      return await this.sourcesFor(range)
    } catch {
      return this.logFallback(range)
    }
  }

  async dashboard(query: Record<string, unknown>): Promise<DashboardData> {
    const range = parseRange(query, this.now())
    return this.cached(`stats:dashboard:${range.start}:${range.end}`, async () => {
      const previous = previousRange(range)
      const previousParsed: StatsRange = {
        ...range,
        start: previous.from.toISOString().slice(0, 10),
        end: previous.to.toISOString().slice(0, 10),
        from: new Date(previous.from.toISOString().slice(0, 10) + 'T00:00:00.000Z'),
        to: new Date(previous.to.toISOString().slice(0, 10) + 'T23:59:59.999Z')
      }
      const [current, previousSources] = await Promise.all([this.safeSources(range), this.safeSources(previousParsed)])
      return buildDashboardFromDays({
        range,
        previousRange: previousParsed,
        days: current.days,
        previousDays: previousSources.days,
        errorLogs: current.errorLogs
      })
    })
  }

  async modelUsage(query: Record<string, unknown>): Promise<UsageResult<ModelUsageRow>> {
    const range = parseRange(query, this.now())
    return this.cached(`stats:model:${range.start}:${range.end}`, async () => {
      const sources = await this.safeSources(range)
      return buildUsageFromDays(sources.days, range, 'model') as unknown as UsageResult<ModelUsageRow>
    })
  }

  async providerUsage(query: Record<string, unknown>): Promise<UsageResult<ProviderUsageRow>> {
    const range = parseRange(query, this.now())
    return this.cached(`stats:provider:${range.start}:${range.end}`, async () => {
      const sources = await this.safeSources(range)
      return buildUsageFromDays(sources.days, range, 'provider') as unknown as UsageResult<ProviderUsageRow>
    })
  }

  async clientUsage(query: Record<string, unknown>): Promise<UsageResult<ClientUsageRow>> {
    const range = parseRange(query, this.now())
    return this.cached(`stats:client:${range.start}:${range.end}`, async () => {
      const sources = await this.safeSources(range)
      return buildUsageFromDays(sources.days, range, 'client') as unknown as UsageResult<ClientUsageRow>
    })
  }

  async availability(query: Record<string, unknown>): Promise<AvailabilityResult> {
    const range = parseRange(query, this.now())
    return this.cached(`stats:availability:${range.start}:${range.end}`, async () => {
      const sources = await this.safeSources(range)
      return buildAvailabilityFromDays(sources.days, sources.errorLogs)
    })
  }

  async sessionUsage(query: Record<string, unknown>): Promise<SessionUsageResult> {
    const range = parseRange(query, this.now())
    const logs = await this.services.requestLog.listAll({ from: range.from, to: range.to })
    return buildSessionUsage(logs, range, query)
  }
}
