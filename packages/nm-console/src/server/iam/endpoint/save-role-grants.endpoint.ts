import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { saveRoleGrants } from '../../mock/roles.mock.js'
import { bodyOf, paramsOf } from '../../shared/endpoint-utils.js'

/** Replace all grants of a role (mock). */
export function registerSaveRoleGrantsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.iam.save-role-grants',
    method: 'PUT',
    path: '/api/d/iam-roles/:id/grants',
    summary: 'Save role grants (mock)',
    tags: ['nexmux-console', 'iam'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => saveRoleGrants(store, paramsOf(request).id ?? '', bodyOf(request))
  })
}
