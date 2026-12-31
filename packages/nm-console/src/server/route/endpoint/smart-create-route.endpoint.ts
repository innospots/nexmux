import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { smartCreateRoute } from '../../mock/routes.mock.js'
import { bodyOf } from '../../shared/endpoint-utils.js'

/** Create a route draft from a natural-language description (mock). */
export function registerSmartCreateRouteEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.smart-create',
    method: 'POST',
    path: '/api/d/ops/route-smart-create',
    summary: 'Create route draft from natural language',
    tags: ['nexmux-console', 'route'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => smartCreateRoute(store, bodyOf(request))
  })
}
