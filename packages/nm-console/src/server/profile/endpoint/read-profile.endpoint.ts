import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { readProfile } from '../../mock/profile.mock.js'

/** Read personal profile (mock). */
export function registerReadProfileEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.profile.read-profile',
    method: 'GET',
    path: '/api/d/profile',
    summary: 'Read personal profile (mock)',
    tags: ['nexmux-console', 'profile'],
    access: { type: 'public' },
    schema: {},
    handler: () => readProfile(store)
  })
}
