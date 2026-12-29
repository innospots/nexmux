import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { readClientUsage } from '../../stats/mapper/stats.mapper.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Read client usage stats. */
export function registerReadStatsClientUsageEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.stats.read-stats-client-usage',
    method: 'GET',
    path: '/api/d/stats-client-usage',
    summary: 'Read client usage stats',
    tags: ['nexmux-console', 'stats'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => readClientUsage(store)
  })
}
