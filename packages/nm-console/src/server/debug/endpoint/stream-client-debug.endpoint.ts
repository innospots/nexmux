import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { streamClientInvoke } from '../../mock/debug.mock.js'
import { bodyOf } from '../../shared/endpoint-utils.js'

/** Mock client debug invoke stream. */
export function registerStreamClientDebugEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.debug.stream-client',
    method: 'POST',
    path: '/api/d/debug/client-invoke/stream',
    summary: 'Mock client debug invoke stream',
    tags: ['nexmux-console', 'debug'],
    access: { type: 'public' },
    responseMode: 'sse',
    schema: {},
    handler: (request) => streamClientInvoke(store, bodyOf(request))
  })
}
