import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { setModelStatus } from '../../mock/models.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Disable model (mock). */
export function registerDisableModelEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.model.disable-model',
    method: 'POST',
    path: '/api/d/ops/model-disable',
    summary: 'Disable model (mock)',
    tags: ['nexmux-console', 'model'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => setModelStatus(store, codeOf(request), false)
  })
}
