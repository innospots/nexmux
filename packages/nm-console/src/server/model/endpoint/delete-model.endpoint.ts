import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { deleteModel } from '../../mock/models.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Delete model (mock). */
export function registerDeleteModelEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.model.delete-model',
    method: 'DELETE',
    path: '/api/d/models/:id',
    summary: 'Delete model (mock)',
    tags: ['nexmux-console', 'model'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => deleteModel(store, paramsOf(request).id ?? "")
  })
}
