import type { Context } from 'cordis'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { registerReadStatsDashboardEndpoint } from './read-stats-dashboard.endpoint.js'
import { registerReadStatsModelUsageEndpoint } from './read-stats-model-usage.endpoint.js'
import { registerReadStatsProviderUsageEndpoint } from './read-stats-provider-usage.endpoint.js'
import { registerReadStatsClientUsageEndpoint } from './read-stats-client-usage.endpoint.js'
import { registerReadStatsProviderAvailabilityEndpoint } from './read-stats-provider-availability.endpoint.js'
import { registerReadStatsSessionUsageEndpoint } from './read-stats-session-usage.endpoint.js'

/** Register all stats endpoints (one route per endpoint file). */
export function registerStatsEndpoints(context: Context, runtime: ConsoleRuntime): void {
  registerReadStatsDashboardEndpoint(context, runtime)
  registerReadStatsModelUsageEndpoint(context, runtime)
  registerReadStatsProviderUsageEndpoint(context, runtime)
  registerReadStatsClientUsageEndpoint(context, runtime)
  registerReadStatsProviderAvailabilityEndpoint(context, runtime)
  registerReadStatsSessionUsageEndpoint(context, runtime)
}
