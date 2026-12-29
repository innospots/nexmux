import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { modelInvoke } from '../../mock/debug.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Mock model debug invoke. */
export function registerInvokeModelDebugEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.debug.invoke-model-debug',
    method: 'POST',
    path: '/api/d/debug/model-invoke',
    summary: 'Mock model debug invoke',
    tags: ['nexmux-console', 'debug'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => modelInvoke(store, bodyOf(request))
  })
}
