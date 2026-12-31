import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { listRouteMemberOptions } from '../../mock/routes.mock.js'

/** List model options available as route group members. */
export function registerListRouteMemberOptionsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.list-route-member-options',
    method: 'GET',
    path: '/api/d/route-member-options',
    summary: 'List route member model options',
    tags: ['nexmux-console', 'route'],
    access: { type: 'public' },
    schema: {},
    handler: () => listRouteMemberOptions(store)
  })
}
