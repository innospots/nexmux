import type { Context } from 'cordis'
import type { MockStore } from '../../mock/store.js'
import { registerReadStatsDashboardEndpoint } from './read-stats-dashboard.endpoint.js'
import { registerReadStatsModelUsageEndpoint } from './read-stats-model-usage.endpoint.js'
import { registerReadStatsProviderUsageEndpoint } from './read-stats-provider-usage.endpoint.js'
import { registerReadStatsClientUsageEndpoint } from './read-stats-client-usage.endpoint.js'
import { registerReadStatsProviderAvailabilityEndpoint } from './read-stats-provider-availability.endpoint.js'
import { registerReadStatsSessionUsageEndpoint } from './read-stats-session-usage.endpoint.js'

/** Register all stats mock endpoints (one route per endpoint file). */
export function registerStatsEndpoints(context: Context, store: MockStore): void {
  registerReadStatsDashboardEndpoint(context, store)
  registerReadStatsModelUsageEndpoint(context, store)
  registerReadStatsProviderUsageEndpoint(context, store)
  registerReadStatsClientUsageEndpoint(context, store)
  registerReadStatsProviderAvailabilityEndpoint(context, store)
  registerReadStatsSessionUsageEndpoint(context, store)
}
