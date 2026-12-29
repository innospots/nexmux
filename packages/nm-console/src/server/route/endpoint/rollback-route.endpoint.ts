import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { rollbackRoute } from '../../mock/routes.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Rollback route (mock). */
export function registerRollbackRouteEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.rollback-route',
    method: 'POST',
    path: '/api/d/routes/:code/rollback',
    summary: 'Rollback route (mock)',
    tags: ['nexmux-console', 'route'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => rollbackRoute(store, paramsOf(request).code ?? "")
  })
}
