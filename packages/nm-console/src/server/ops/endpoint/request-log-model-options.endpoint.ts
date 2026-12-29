import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { readRequestLogModelOptions } from '../../mock/ops.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** List request log model options. */
export function registerRequestLogModelOptionsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.ops.request-log-model-options',
    method: 'GET',
    path: '/api/d/request-log-model-options',
    summary: 'List request log model options',
    tags: ['nexmux-console', 'ops'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => readRequestLogModelOptions(store)
  })
}
