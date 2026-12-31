import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { listRouteTemplates } from '../../mock/routes.mock.js'

/** List built-in route creation templates. */
export function registerListRouteTemplatesEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  void store
  api.register({
    id: 'nexmux.console.route.list-route-templates',
    method: 'GET',
    path: '/api/d/route-templates',
    summary: 'List route creation templates',
    tags: ['nexmux-console', 'route'],
    access: { type: 'public' },
    schema: {},
    handler: () => listRouteTemplates()
  })
}
