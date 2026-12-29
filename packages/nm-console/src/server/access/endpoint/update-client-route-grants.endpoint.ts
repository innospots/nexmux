import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { updateClientRouteGrants } from '../../mock/access.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Update client route grants (mock). */
export function registerUpdateClientRouteGrantsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.update-client-route-grants',
    method: 'PUT',
    path: '/api/d/clients/:id/route-grants',
    summary: 'Update client route grants (mock)',
    tags: ['nexmux-console', 'access'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => updateClientRouteGrants(store, paramsOf(request).id ?? "", bodyOf(request))
  })
}
