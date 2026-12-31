import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { deleteRoleBinding } from '../../mock/roles.mock.js'
import { paramsOf } from '../../shared/endpoint-utils.js'

/** Remove a role member binding (mock). */
export function registerDeleteRoleBindingEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.iam.delete-role-binding',
    method: 'DELETE',
    path: '/api/d/iam-bindings/:id',
    summary: 'Delete role binding (mock)',
    tags: ['nexmux-console', 'iam'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => deleteRoleBinding(store, paramsOf(request).id ?? '')
  })
}
