import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { getCost } from '../../mock/ops.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Read a cost record. */
export function registerReadCostEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.ops.read-cost',
    method: 'GET',
    path: '/api/d/costs/:id',
    summary: 'Read a cost record',
    tags: ['nexmux-console', 'ops'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => getCost(store, paramsOf(request).id ?? "")
  })
}
