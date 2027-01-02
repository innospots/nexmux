import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf, paramsOf } from '../../shared/endpoint-utils.js'
import { ModelCompatService } from '../service/model-compat.service.js'

/** Update a provider model binding of a logical model family. */
export function registerUpdateModelSupplierEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.model.updateSupplier',
    method: 'PUT',
    path: '/api/d/models/:code/suppliers/:providerModelId',
    summary: 'Update a provider model binding of a model family',
    tags: ['nexmux-console', 'model'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.model.supplier.update', resource: NEXMUX_RESOURCE_CODES.providerManage },
    schema: { body: { type: 'object' } },
    handler: (request) => {
      const params = paramsOf(request)
      return new ModelCompatService(runtime, runtime.forActor(actorOf(request))).updateSupplier(
        params.code ?? '',
        decodeURIComponent(params.providerModelId ?? ''),
        bodyOf(request)
      )
    }
  })
}
