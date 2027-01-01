import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, queryOf } from '../../shared/endpoint-utils.js'
import { StatsQueryService } from '../service/stats-query.service.js'

/** Read gateway usage */
export function registerReadStatsClientUsageEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.stats.readStatsClientUsage',
    method: 'GET',
    path: '/api/d/stats-client-usage',
    summary: 'Read gateway usage',
    tags: ['nexmux-console', 'stats'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.usageView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global request logs' },
    schema: {},
    handler: (request) => new StatsQueryService(runtime.forActor(actorOf(request))).clientUsage(queryOf(request))
  })
}
