import type { Context } from 'cordis'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { registerInvokeModelDebugEndpoint } from './invoke-model-debug.endpoint.js'
import { registerInvokeClientDebugEndpoint } from './invoke-client-debug.endpoint.js'
import { registerStreamModelDebugEndpoint } from './stream-model-debug.endpoint.js'
import { registerStreamClientDebugEndpoint } from './stream-client-debug.endpoint.js'

/** Register runtime debug endpoints (requires nexmux.console.debug:invoke). */
export function registerDebugEndpoints(context: Context, runtime: ConsoleRuntime): void {
  registerInvokeModelDebugEndpoint(context, runtime)
  registerInvokeClientDebugEndpoint(context, runtime)
  registerStreamModelDebugEndpoint(context, runtime)
  registerStreamClientDebugEndpoint(context, runtime)
}
