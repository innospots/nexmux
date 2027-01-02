import type { Context } from 'cordis'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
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
import { registerAddModelSupplierEndpoint } from './add-model-supplier.endpoint.js'
import { registerUpdateModelSupplierEndpoint } from './update-model-supplier.endpoint.js'
import { registerDeleteModelSupplierEndpoint } from './delete-model-supplier.endpoint.js'

/** Register all model catalog compatibility endpoints (one route per endpoint file). */
export function registerModelEndpoints(context: Context, runtime: ConsoleRuntime): void {
  registerListModelsEndpoint(context, runtime)
  registerReadModelEndpoint(context, runtime)
  registerListModelOptionsEndpoint(context, runtime)
  registerCreateModelEndpoint(context, runtime)
  registerCreateModelRestEndpoint(context, runtime)
  registerSaveModelEndpoint(context, runtime)
  registerDeleteModelEndpoint(context, runtime)
  registerEnableModelEndpoint(context, runtime)
  registerDisableModelEndpoint(context, runtime)
  registerInvokeTestModelEndpoint(context, runtime)
  registerAddModelSupplierEndpoint(context, runtime)
  registerUpdateModelSupplierEndpoint(context, runtime)
  registerDeleteModelSupplierEndpoint(context, runtime)
}
