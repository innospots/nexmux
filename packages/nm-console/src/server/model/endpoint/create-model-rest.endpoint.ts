import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { createModel } from '../../mock/models.mock.js'
import { bodyOf } from '../../shared/endpoint-utils.js'

/** Create model via REST collection route (legacy provider pull/import contract). */
export function registerCreateModelRestEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.model.create-rest',
    method: 'POST',
    path: '/api/d/models',
    summary: 'Create model via REST (mock)',
    tags: ['nexmux-console', 'model'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => createModel(store, bodyOf(request))
  })
}
