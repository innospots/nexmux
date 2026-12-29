import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { createRoute } from '../../mock/routes.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Create route (mock). */
export function registerCreateRouteEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.create-route',
    method: 'POST',
    path: '/api/d/ops/route-create',
    summary: 'Create route (mock)',
    tags: ['nexmux-console', 'route'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => createRoute(store, bodyOf(request))
  })
}
