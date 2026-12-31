import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { readResourceCatalog } from '../../mock/roles.mock.js'

/** Read resource catalog for role permission assignment (mock). */
export function registerReadResourceCatalogEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.iam.read-resource-catalog',
    method: 'GET',
    path: '/api/d/iam-resources/catalog',
    summary: 'Read resource catalog (mock)',
    tags: ['nexmux-console', 'iam'],
    access: { type: 'public' },
    schema: {},
    handler: () => readResourceCatalog(store)
  })
}
