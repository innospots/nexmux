import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf } from '../../shared/endpoint-utils.js'
import { DebugService } from '../service/debug.service.js'

/** Stream a client debug invocation. */
export function registerStreamClientDebugEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.debug.streamClientDebug',
    method: 'POST',
    path: '/api/d/debug/client-invoke/stream',
    summary: 'Stream a client debug invocation',
    tags: ['nexmux-console', 'debug'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.debugInvoke, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform debug invocation' },
    responseMode: 'sse',
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new DebugService(runtime, runtime.forActor(actorOf(request))).streamClient(bodyOf(request), request.signal)
  })
}
