import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { listRouteGroups } from '../../mock/route-groups.mock.js'
import { queryOf } from '../../shared/endpoint-utils.js'

/** List route groups with monitoring summary. */
export function registerListRouteGroupsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.list-route-groups',
    method: 'GET',
    path: '/api/d/route-groups',
    summary: 'List route groups',
    tags: ['nexmux-console', 'route-group'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => listRouteGroups(store, queryOf(request))
  })
}
