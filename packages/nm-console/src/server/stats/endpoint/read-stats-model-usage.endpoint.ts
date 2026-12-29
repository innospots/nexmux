import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { readModelUsage } from '../../stats/mapper/stats.mapper.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Read model usage stats. */
export function registerReadStatsModelUsageEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.stats.read-stats-model-usage',
    method: 'GET',
    path: '/api/d/stats-model-usage',
    summary: 'Read model usage stats',
    tags: ['nexmux-console', 'stats'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => readModelUsage(store)
  })
}
