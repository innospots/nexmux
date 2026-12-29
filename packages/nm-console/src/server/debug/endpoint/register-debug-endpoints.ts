import type { Context } from 'cordis'
import type { MockStore } from '../../mock/store.js'
import { registerInvokeModelDebugEndpoint } from './invoke-model-debug.endpoint.js'
import { registerInvokeClientDebugEndpoint } from './invoke-client-debug.endpoint.js'
import { registerStreamModelDebugEndpoint } from './stream-model-debug.endpoint.js'
import { registerStreamClientDebugEndpoint } from './stream-client-debug.endpoint.js'

/** Register all debug mock endpoints (including SSE streams). */
export function registerDebugEndpoints(context: Context, store: MockStore): void {
  registerInvokeModelDebugEndpoint(context, store)
  registerInvokeClientDebugEndpoint(context, store)
  registerStreamModelDebugEndpoint(context, store)
  registerStreamClientDebugEndpoint(context, store)
}
