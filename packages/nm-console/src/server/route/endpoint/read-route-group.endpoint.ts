import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { getRouteGroup } from '../../mock/route-groups.mock.js'
import { paramsOf } from '../../shared/endpoint-utils.js'

/** Read one route group. */
export function registerReadRouteGroupEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.read-route-group',
    method: 'GET',
    path: '/api/d/route-groups/:code',
    summary: 'Read a route group',
    tags: ['nexmux-console', 'route-group'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => getRouteGroup(store, paramsOf(request).code ?? '')
  })
}
