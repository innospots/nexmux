import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { listRoutes } from '../../mock/routes.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** List routes. */
export function registerListRoutesEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.list-routes',
    method: 'GET',
    path: '/api/d/routes',
    summary: 'List routes',
    tags: ['nexmux-console', 'route'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => listRoutes(store, queryOf(request))
  })
}
