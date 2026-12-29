import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { readProviderUsage } from '../../stats/mapper/stats.mapper.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Read provider usage stats. */
export function registerReadStatsProviderUsageEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.stats.read-stats-provider-usage',
    method: 'GET',
    path: '/api/d/stats-provider-usage',
    summary: 'Read provider usage stats',
    tags: ['nexmux-console', 'stats'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => readProviderUsage(store)
  })
}
