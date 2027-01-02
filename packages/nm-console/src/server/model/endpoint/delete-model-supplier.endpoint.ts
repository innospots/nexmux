import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { ModelCompatService } from '../service/model-compat.service.js'

/** Remove a provider model binding from a logical model family. */
export function registerDeleteModelSupplierEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.model.deleteSupplier',
    method: 'DELETE',
    path: '/api/d/models/:code/suppliers/:providerModelId',
    summary: 'Remove a provider model binding from a model family',
    tags: ['nexmux-console', 'model'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.model.supplier.delete', resource: NEXMUX_RESOURCE_CODES.providerManage },
    schema: {},
    handler: (request) => {
      const params = paramsOf(request)
      return new ModelCompatService(runtime, runtime.forActor(actorOf(request))).deleteSupplier(
        params.code ?? '',
        decodeURIComponent(params.providerModelId ?? '')
      )
    }
  })
}
