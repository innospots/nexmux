import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { listCosts } from '../../mock/ops.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** List cost records. */
export function registerListCostsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.ops.list-costs',
    method: 'GET',
    path: '/api/d/costs',
    summary: 'List cost records',
    tags: ['nexmux-console', 'ops'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => listCosts(store, queryOf(request))
  })
}
