import type { Context } from 'cordis'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { registerListModelCatalogEndpoint } from './list-model-catalog.endpoint.js'
import { registerReadModelCatalogEndpoint } from './read-model-catalog.endpoint.js'

/** Register read-only model catalog endpoints. */
export function registerModelCatalogEndpoints(context: Context, runtime: ConsoleRuntime): void {
  registerListModelCatalogEndpoint(context, runtime)
  registerReadModelCatalogEndpoint(context, runtime)
}
