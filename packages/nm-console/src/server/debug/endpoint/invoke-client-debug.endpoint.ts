import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf } from '../../shared/endpoint-utils.js'
import { DebugService } from '../service/debug.service.js'

/** Invoke a client through the runtime debug channel. */
export function registerInvokeClientDebugEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.debug.invokeClientDebug',
    method: 'POST',
    path: '/api/d/debug/client-invoke',
    summary: 'Invoke a client through the runtime debug channel',
    tags: ['nexmux-console', 'debug'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.debugInvoke, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform debug invocation' },
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new DebugService(runtime, runtime.forActor(actorOf(request))).clientInvoke(bodyOf(request))
  })
}
