import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { createModel } from '../../mock/models.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Create model (mock). */
export function registerCreateModelEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.model.create-model',
    method: 'POST',
    path: '/api/d/ops/model-create',
    summary: 'Create model (mock)',
    tags: ['nexmux-console', 'model'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => createModel(store, bodyOf(request))
  })
}
