import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { invokeTestModel } from '../../mock/models.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Mock model invoke test. */
export function registerInvokeTestModelEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.model.invoke-test-model',
    method: 'POST',
    path: '/api/d/ops/model-invoke-test',
    summary: 'Mock model invoke test',
    tags: ['nexmux-console', 'model'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => invokeTestModel(store, codeOf(request))
  })
}
