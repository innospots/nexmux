import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { setModelStatus } from '../../mock/models.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Enable model (mock). */
export function registerEnableModelEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.model.enable-model',
    method: 'POST',
    path: '/api/d/ops/model-enable',
    summary: 'Enable model (mock)',
    tags: ['nexmux-console', 'model'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => setModelStatus(store, codeOf(request), true)
  })
}
