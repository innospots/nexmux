import type { Context } from 'cordis'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { registerReadConfigSnapshotEndpoint } from './read-config-snapshot.endpoint.js'

/** Register internal APIs owned by nexmux.console. */
export function registerInternalConfigEndpoints(context: Context, runtime: ConsoleRuntime): void {
  registerReadConfigSnapshotEndpoint(context, runtime)
}
