import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { readUser } from '../../mock/users.mock.js'
import { paramsOf } from '../../shared/endpoint-utils.js'

/** Read user detail (mock). */
export function registerReadUserEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.iam.read-user',
    method: 'GET',
    path: '/api/d/iam-users/:id',
    summary: 'Read user detail (mock)',
    tags: ['nexmux-console', 'iam'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => readUser(store, paramsOf(request).id ?? '')
  })
}
