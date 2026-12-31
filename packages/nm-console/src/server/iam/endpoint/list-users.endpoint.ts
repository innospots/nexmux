import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { listUsers } from '../../mock/users.mock.js'
import { queryOf } from '../../shared/endpoint-utils.js'

/** List users (mock). */
export function registerListUsersEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.iam.list-users',
    method: 'GET',
    path: '/api/d/iam-users',
    summary: 'List users (mock)',
    tags: ['nexmux-console', 'iam'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => listUsers(store, queryOf(request))
  })
}
