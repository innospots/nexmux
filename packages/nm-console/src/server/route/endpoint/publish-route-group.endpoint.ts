import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { publishRouteGroup } from '../../mock/route-groups.mock.js'
import { paramsOf } from '../../shared/endpoint-utils.js'

/** Publish a route group to its gateway entrances. */
export function registerPublishRouteGroupEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.publish-route-group',
    method: 'POST',
    path: '/api/d/route-groups/:code/publish',
    summary: 'Publish route group to gateway entrances',
    tags: ['nexmux-console', 'route-group'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => publishRouteGroup(store, paramsOf(request).code ?? '')
  })
}
