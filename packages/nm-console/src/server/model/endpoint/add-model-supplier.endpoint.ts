import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf, paramsOf } from '../../shared/endpoint-utils.js'
import { ModelCompatService } from '../service/model-compat.service.js'

/** Add a provider model binding to a logical model family. */
export function registerAddModelSupplierEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.model.addSupplier',
    method: 'POST',
    path: '/api/d/models/:code/suppliers',
    summary: 'Add a provider model binding to a model family',
    tags: ['nexmux-console', 'model'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.model.supplier.add', resource: NEXMUX_RESOURCE_CODES.providerManage },
    schema: { body: { type: 'object' } },
    successStatus: 201,
    handler: (request) =>
      new ModelCompatService(runtime, runtime.forActor(actorOf(request))).addSupplier(
        paramsOf(request).code ?? '',
        bodyOf(request)
      )
  })
}
