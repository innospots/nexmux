import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { clientInvoke } from '../../mock/debug.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Mock client debug invoke. */
export function registerInvokeClientDebugEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.debug.invoke-client-debug',
    method: 'POST',
    path: '/api/d/debug/client-invoke',
    summary: 'Mock client debug invoke',
    tags: ['nexmux-console', 'debug'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => clientInvoke(store, bodyOf(request))
  })
}
