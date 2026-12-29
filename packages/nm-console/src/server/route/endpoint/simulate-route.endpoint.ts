import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { simulateRoute } from '../../mock/routes.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Simulate route invoke (mock). */
export function registerSimulateRouteEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.simulate-route',
    method: 'POST',
    path: '/api/d/routes/:code/simulate',
    summary: 'Simulate route invoke (mock)',
    tags: ['nexmux-console', 'route'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => simulateRoute(store, paramsOf(request).code ?? "")
  })
}
