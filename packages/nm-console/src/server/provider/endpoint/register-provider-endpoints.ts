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
import { registerListProviderTemplatesEndpoint } from './list-provider-templates.endpoint.js'
import { registerReadProviderTemplateEndpoint } from './read-provider-template.endpoint.js'
import { registerApplyProviderModelsEndpoint } from './apply-provider-models.endpoint.js'
import { registerListProviderModelsViewEndpoint } from './list-provider-models-view.endpoint.js'
import { registerAddProviderModelEndpoint } from './add-provider-model.endpoint.js'
import { registerTestProviderModelsEndpoint } from './test-provider-models.endpoint.js'
import { registerClearProviderModelCacheEndpoint } from './clear-provider-model-cache.endpoint.js'
import { registerSaveProviderModelSettingsEndpoint } from './save-provider-model-settings.endpoint.js'
import { registerDetectProviderProtocolEndpoint } from './detect-provider-protocol.endpoint.js'
import { registerQuickTestProviderEndpoint } from './quick-test-provider.endpoint.js'
import { registerDiscoverProviderModelsEndpoint } from './discover-provider-models.endpoint.js'
import { registerFetchProviderIconEndpoint } from './fetch-provider-icon.endpoint.js'
import { registerCheckProviderModelEndpoint } from './check-provider-model.endpoint.js'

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
  registerListProviderTemplatesEndpoint(context, store)
  registerReadProviderTemplateEndpoint(context, store)
  registerApplyProviderModelsEndpoint(context, store)
  registerListProviderModelsViewEndpoint(context, store)
  registerAddProviderModelEndpoint(context, store)
  registerTestProviderModelsEndpoint(context, store)
  registerClearProviderModelCacheEndpoint(context, store)
  registerSaveProviderModelSettingsEndpoint(context, store)
  registerDetectProviderProtocolEndpoint(context, store)
  registerQuickTestProviderEndpoint(context, store)
  registerDiscoverProviderModelsEndpoint(context, store)
  registerFetchProviderIconEndpoint(context, store)
  registerCheckProviderModelEndpoint(context, store)
}
