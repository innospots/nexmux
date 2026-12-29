import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { streamModelInvoke } from '../../mock/debug.mock.js'
import { bodyOf } from '../../shared/endpoint-utils.js'

/** Mock model debug invoke stream. */
export function registerStreamModelDebugEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.debug.stream-model',
    method: 'POST',
    path: '/api/d/debug/model-invoke/stream',
    summary: 'Mock model debug invoke stream',
    tags: ['nexmux-console', 'debug'],
    access: { type: 'public' },
    responseMode: 'sse',
    schema: {},
    handler: (request) => streamModelInvoke(store, bodyOf(request))
  })
}
