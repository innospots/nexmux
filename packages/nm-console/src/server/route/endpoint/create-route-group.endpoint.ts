import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { createRouteGroup } from '../../mock/route-groups.mock.js'
import { bodyOf } from '../../shared/endpoint-utils.js'

/** Create a route group. */
export function registerCreateRouteGroupEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.create-route-group',
    method: 'POST',
    path: '/api/d/route-groups',
    summary: 'Create route group',
    tags: ['nexmux-console', 'route-group'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => createRouteGroup(store, bodyOf(request))
  })
}
