import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { saveRouteGroup } from '../../mock/route-groups.mock.js'
import { bodyOf, paramsOf } from '../../shared/endpoint-utils.js'

/** Save a route group. */
export function registerSaveRouteGroupEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.save-route-group',
    method: 'POST',
    path: '/api/d/route-groups/:code',
    summary: 'Save route group',
    tags: ['nexmux-console', 'route-group'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => saveRouteGroup(store, paramsOf(request).code ?? '', bodyOf(request))
  })
}
