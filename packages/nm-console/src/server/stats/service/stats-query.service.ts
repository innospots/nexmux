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
import { parseRange, type StatsRange } from './stats-helpers.js'
import { buildDashboard } from './stats-dashboard.builder.js'
import { buildSessionUsage } from './stats-session.builder.js'
import { buildAvailability, buildUsage } from './stats-usage.builder.js'

function previousRange(range: StatsRange): { from: Date; to: Date } {
  const length = range.to.getTime() - range.from.getTime() + 1
  return { from: new Date(range.from.getTime() - length), to: new Date(range.from.getTime() - 1) }
}

/** Aggregated dashboard, usage, availability and session statistics from request logs. */
export class StatsQueryService {
  constructor(private readonly services: ConsoleServices) {}

  private async logsFor(from: Date, to: Date) {
    return this.services.requestLog.listAll({ from, to })
  }

  async dashboard(query: Record<string, unknown>): Promise<DashboardData> {
    const range = parseRange(query)
    const previous = previousRange(range)
    const [logs, previousLogs] = await Promise.all([
      this.logsFor(range.from, range.to),
      this.logsFor(previous.from, previous.to)
    ])
    return buildDashboard(logs, previousLogs, range)
  }

  async modelUsage(query: Record<string, unknown>): Promise<UsageResult<ModelUsageRow>> {
    const range = parseRange(query)
    const logs = await this.logsFor(range.from, range.to)
    return buildUsage(logs, range, 'model') as unknown as UsageResult<ModelUsageRow>
  }

  async providerUsage(query: Record<string, unknown>): Promise<UsageResult<ProviderUsageRow>> {
    const range = parseRange(query)
    const logs = await this.logsFor(range.from, range.to)
    return buildUsage(logs, range, 'provider') as unknown as UsageResult<ProviderUsageRow>
  }

  async clientUsage(query: Record<string, unknown>): Promise<UsageResult<ClientUsageRow>> {
    const range = parseRange(query)
    const logs = await this.logsFor(range.from, range.to)
    return buildUsage(logs, range, 'client') as unknown as UsageResult<ClientUsageRow>
  }

  async availability(query: Record<string, unknown>): Promise<AvailabilityResult> {
    const range = parseRange(query)
    const logs = await this.logsFor(range.from, range.to)
    return buildAvailability(logs)
  }

  async sessionUsage(query: Record<string, unknown>): Promise<SessionUsageResult> {
    const range = parseRange(query)
    const logs = await this.logsFor(range.from, range.to)
    return buildSessionUsage(logs, range, query)
  }
}
