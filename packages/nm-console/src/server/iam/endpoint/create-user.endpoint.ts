import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { createUser } from '../../mock/users.mock.js'
import { bodyOf } from '../../shared/endpoint-utils.js'

/** Create user with initial password and role bindings (mock). */
export function registerCreateUserEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.iam.create-user',
    method: 'POST',
    path: '/api/d/iam-users',
    summary: 'Create user (mock)',
    tags: ['nexmux-console', 'iam'],
    access: { type: 'public' },
    schema: {},
    successStatus: 201,
    handler: (request) => createUser(store, bodyOf(request))
  })
}
