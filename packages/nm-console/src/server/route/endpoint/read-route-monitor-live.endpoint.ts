import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { queryOf } from '../../shared/endpoint-utils.js'
import { getRouteMonitorLive } from '../../mock/route-monitor-live.mock.js'

/** Real-time route monitoring snapshot for the live board. */
export function registerReadRouteMonitorLiveEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.read-route-monitor-live',
    method: 'GET',
    path: '/api/d/route-monitor-live',
    summary: 'Read real-time route monitoring snapshot',
    tags: ['nexmux-console', 'route-group', 'monitor', 'live'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => getRouteMonitorLive(store, queryOf(request))
  })
}
