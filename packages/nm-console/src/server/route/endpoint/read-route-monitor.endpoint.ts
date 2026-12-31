import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { queryOf } from '../../shared/endpoint-utils.js'
import { getRouteMonitor } from '../../mock/route-groups.mock.js'

/** Route and route-group monitoring overview. */
export function registerReadRouteMonitorEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.read-route-monitor',
    method: 'GET',
    path: '/api/d/route-monitor',
    summary: 'Read route and route-group monitoring',
    tags: ['nexmux-console', 'route-group', 'monitor'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => getRouteMonitor(store, queryOf(request))
  })
}
