import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { readRoleGrants } from '../../mock/roles.mock.js'
import { paramsOf } from '../../shared/endpoint-utils.js'

/** Read role grants (mock). */
export function registerReadRoleGrantsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.iam.read-role-grants',
    method: 'GET',
    path: '/api/d/iam-roles/:id/grants',
    summary: 'Read role grants (mock)',
    tags: ['nexmux-console', 'iam'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => readRoleGrants(store, paramsOf(request).id ?? '')
  })
}
