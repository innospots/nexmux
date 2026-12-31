import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { readRole } from '../../mock/roles.mock.js'
import { paramsOf } from '../../shared/endpoint-utils.js'

/** Read role detail (mock). */
export function registerReadRoleEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.iam.read-role',
    method: 'GET',
    path: '/api/d/iam-roles/:id',
    summary: 'Read role detail (mock)',
    tags: ['nexmux-console', 'iam'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => readRole(store, paramsOf(request).id ?? '')
  })
}
