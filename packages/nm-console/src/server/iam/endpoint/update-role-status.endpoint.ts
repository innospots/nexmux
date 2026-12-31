import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { updateRole } from '../../mock/roles.mock.js'
import { bodyOf, paramsOf } from '../../shared/endpoint-utils.js'

/** Update role status (mock). */
export function registerUpdateRoleStatusEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.iam.update-role-status',
    method: 'PATCH',
    path: '/api/d/iam-roles/:id',
    summary: 'Update role status (mock)',
    tags: ['nexmux-console', 'iam'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => updateRole(store, paramsOf(request).id ?? '', bodyOf(request))
  })
}
