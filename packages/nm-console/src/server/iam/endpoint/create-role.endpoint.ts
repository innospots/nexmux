import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { createRole } from '../../mock/roles.mock.js'
import { bodyOf } from '../../shared/endpoint-utils.js'

/** Create role (mock). */
export function registerCreateRoleEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.iam.create-role',
    method: 'POST',
    path: '/api/d/iam-roles',
    summary: 'Create role (mock)',
    tags: ['nexmux-console', 'iam'],
    access: { type: 'public' },
    schema: {},
    successStatus: 201,
    handler: (request) => createRole(store, bodyOf(request))
  })
}
