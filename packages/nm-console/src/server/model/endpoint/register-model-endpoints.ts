import type { Context } from 'cordis'
import type { MockStore } from '../../mock/store.js'
import { registerListModelsEndpoint } from './list-models.endpoint.js'
import { registerReadModelEndpoint } from './read-model.endpoint.js'
import { registerListModelOptionsEndpoint } from './list-model-options.endpoint.js'
import { registerCreateModelEndpoint } from './create-model.endpoint.js'
import { registerCreateModelRestEndpoint } from './create-model-rest.endpoint.js'
import { registerSaveModelEndpoint } from './save-model.endpoint.js'
import { registerDeleteModelEndpoint } from './delete-model.endpoint.js'
import { registerEnableModelEndpoint } from './enable-model.endpoint.js'
import { registerDisableModelEndpoint } from './disable-model.endpoint.js'
import { registerInvokeTestModelEndpoint } from './invoke-test-model.endpoint.js'

/** Register all model mock endpoints (one route per endpoint file). */
export function registerModelEndpoints(context: Context, store: MockStore): void {
  registerListModelsEndpoint(context, store)
  registerReadModelEndpoint(context, store)
  registerListModelOptionsEndpoint(context, store)
  registerCreateModelEndpoint(context, store)
  registerCreateModelRestEndpoint(context, store)
  registerSaveModelEndpoint(context, store)
  registerDeleteModelEndpoint(context, store)
  registerEnableModelEndpoint(context, store)
  registerDisableModelEndpoint(context, store)
  registerInvokeTestModelEndpoint(context, store)
}
