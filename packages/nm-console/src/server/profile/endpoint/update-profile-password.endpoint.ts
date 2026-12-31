import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { updateProfilePassword } from '../../mock/profile.mock.js'
import { bodyOf } from '../../shared/endpoint-utils.js'

/** Change personal password (mock). */
export function registerUpdateProfilePasswordEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.profile.update-profile-password',
    method: 'PUT',
    path: '/api/d/profile/password',
    summary: 'Change personal password (mock)',
    tags: ['nexmux-console', 'profile'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => updateProfilePassword(store, bodyOf(request))
  })
}
