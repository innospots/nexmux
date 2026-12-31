import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { disableUser } from '../../mock/users.mock.js'
import { paramsOf } from '../../shared/endpoint-utils.js'

/** Disable a user account (mock). */
export function registerDisableUserEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.iam.disable-user',
    method: 'POST',
    path: '/api/d/iam-users/:id/disable',
    summary: 'Disable user (mock)',
    tags: ['nexmux-console', 'iam'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => disableUser(store, paramsOf(request).id ?? '')
  })
}
