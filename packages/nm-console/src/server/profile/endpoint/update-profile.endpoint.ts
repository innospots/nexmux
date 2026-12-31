import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { updateProfile } from '../../mock/profile.mock.js'
import { bodyOf } from '../../shared/endpoint-utils.js'

/** Update personal profile nickname and email (mock). */
export function registerUpdateProfileEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.profile.update-profile',
    method: 'PUT',
    path: '/api/d/profile',
    summary: 'Update personal profile (mock)',
    tags: ['nexmux-console', 'profile'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => updateProfile(store, bodyOf(request))
  })
}
