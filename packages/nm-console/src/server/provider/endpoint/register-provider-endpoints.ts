import type { Context } from 'cordis'
import type { MockStore } from '../../mock/store.js'
import { registerListProvidersEndpoint } from './list-providers.endpoint.js'
import { registerReadProviderEndpoint } from './read-provider.endpoint.js'
import { registerPullProviderModelsEndpoint } from './pull-provider-models.endpoint.js'
import { registerListProviderOptionsEndpoint } from './list-provider-options.endpoint.js'
import { registerCreateProviderEndpoint } from './create-provider.endpoint.js'
import { registerSaveProviderEndpoint } from './save-provider.endpoint.js'
import { registerDeleteProviderEndpoint } from './delete-provider.endpoint.js'
import { registerEnableProviderEndpoint } from './enable-provider.endpoint.js'
import { registerDisableProviderEndpoint } from './disable-provider.endpoint.js'
import { registerConnectionTestProviderEndpoint } from './connection-test-provider.endpoint.js'

/** Register all provider mock endpoints (one route per endpoint file). */
export function registerProviderEndpoints(context: Context, store: MockStore): void {
  registerListProvidersEndpoint(context, store)
  registerReadProviderEndpoint(context, store)
  registerPullProviderModelsEndpoint(context, store)
  registerListProviderOptionsEndpoint(context, store)
  registerCreateProviderEndpoint(context, store)
  registerSaveProviderEndpoint(context, store)
  registerDeleteProviderEndpoint(context, store)
  registerEnableProviderEndpoint(context, store)
  registerDisableProviderEndpoint(context, store)
  registerConnectionTestProviderEndpoint(context, store)
}
