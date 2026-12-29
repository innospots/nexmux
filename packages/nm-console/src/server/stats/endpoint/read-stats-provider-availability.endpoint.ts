import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { readAvailability } from '../../stats/mapper/stats.mapper.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Read provider availability stats. */
export function registerReadStatsProviderAvailabilityEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.stats.read-stats-provider-availability',
    method: 'GET',
    path: '/api/d/stats-provider-availability',
    summary: 'Read provider availability stats',
    tags: ['nexmux-console', 'stats'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => readAvailability(store)
  })
}
