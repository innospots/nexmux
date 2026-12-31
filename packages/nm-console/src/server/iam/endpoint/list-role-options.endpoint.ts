import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { listUserRoleOptions } from '../../mock/users.mock.js'

/** List role options for user creation forms (mock). */
export function registerListRoleOptionsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.iam.list-role-options',
    method: 'GET',
    path: '/api/d/iam-role-options',
    summary: 'List role options for user assignment (mock)',
    tags: ['nexmux-console', 'iam'],
    access: { type: 'public' },
    schema: {},
    handler: () => listUserRoleOptions(store)
  })
}
