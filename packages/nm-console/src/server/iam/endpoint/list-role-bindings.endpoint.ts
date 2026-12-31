import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { listRoleBindings } from '../../mock/roles.mock.js'
import { queryOf } from '../../shared/endpoint-utils.js'

/** List role member bindings (mock). */
export function registerListRoleBindingsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.iam.list-role-bindings',
    method: 'GET',
    path: '/api/d/iam-bindings',
    summary: 'List role bindings (mock)',
    tags: ['nexmux-console', 'iam'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => listRoleBindings(store, queryOf(request))
  })
}
