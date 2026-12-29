import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { readDashboard } from '../../stats/mapper/stats.mapper.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Read dashboard stats. */
export function registerReadStatsDashboardEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.stats.read-stats-dashboard',
    method: 'GET',
    path: '/api/d/stats-dashboard',
    summary: 'Read dashboard stats',
    tags: ['nexmux-console', 'stats'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => readDashboard(store)
  })
}
