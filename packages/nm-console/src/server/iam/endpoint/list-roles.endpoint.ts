import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { listRoles } from '../../mock/roles.mock.js'
import { queryOf } from '../../shared/endpoint-utils.js'

/** List roles (mock). */
export function registerListRolesEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.iam.list-roles',
    method: 'GET',
    path: '/api/d/iam-roles',
    summary: 'List roles (mock)',
    tags: ['nexmux-console', 'iam'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => listRoles(store, queryOf(request))
  })
}
