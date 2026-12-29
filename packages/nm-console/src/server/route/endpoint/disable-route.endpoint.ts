import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { setRouteStatus } from '../../mock/routes.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Disable route (mock). */
export function registerDisableRouteEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.disable-route',
    method: 'POST',
    path: '/api/d/ops/route-disable',
    summary: 'Disable route (mock)',
    tags: ['nexmux-console', 'route'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => setRouteStatus(store, codeOf(request), false)
  })
}
