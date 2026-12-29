import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { updateRoute } from '../../mock/routes.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Save route (mock). */
export function registerSaveRouteEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.save-route',
    method: 'POST',
    path: '/api/d/ops/route-save',
    summary: 'Save route (mock)',
    tags: ['nexmux-console', 'route'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => updateRoute(store, codeOf(request), bodyOf(request))
  })
}
