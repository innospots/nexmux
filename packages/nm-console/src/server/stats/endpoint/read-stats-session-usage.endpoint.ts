import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { readSessionUsage } from '../../stats/mapper/stats.mapper.js'
import { queryOf } from '../../shared/endpoint-utils.js'

/** Read session usage stats. */
export function registerReadStatsSessionUsageEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.stats.read-stats-session-usage',
    method: 'GET',
    path: '/api/d/stats-session-usage',
    summary: 'Read session usage stats',
    tags: ['nexmux-console', 'stats'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => readSessionUsage(store, queryOf(request))
  })
}
