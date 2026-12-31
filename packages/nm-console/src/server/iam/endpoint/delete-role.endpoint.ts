import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { deleteRole } from '../../mock/roles.mock.js'
import { paramsOf } from '../../shared/endpoint-utils.js'

/** Delete role (mock). */
export function registerDeleteRoleEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.iam.delete-role',
    method: 'DELETE',
    path: '/api/d/iam-roles/:id',
    summary: 'Delete role (mock)',
    tags: ['nexmux-console', 'iam'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => deleteRole(store, paramsOf(request).id ?? '')
  })
}
