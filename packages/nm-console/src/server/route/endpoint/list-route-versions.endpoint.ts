import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { listRouteVersions } from '../../mock/routes.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** List route versions (mock). */
export function registerListRouteVersionsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.list-route-versions',
    method: 'GET',
    path: '/api/d/routes/:code/versions',
    summary: 'List route versions (mock)',
    tags: ['nexmux-console', 'route'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => listRouteVersions(store, paramsOf(request).code ?? "")
  })
}
