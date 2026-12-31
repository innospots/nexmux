import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { resetUserPassword } from '../../mock/users.mock.js'
import { bodyOf, paramsOf } from '../../shared/endpoint-utils.js'

/** Reset a user's password, generating a temporary password when none is supplied (mock). */
export function registerResetUserPasswordEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.iam.reset-user-password',
    method: 'POST',
    path: '/api/d/iam-users/:id/reset-password',
    summary: 'Reset user password (mock)',
    tags: ['nexmux-console', 'iam'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => resetUserPassword(store, paramsOf(request).id ?? '', bodyOf(request))
  })
}
