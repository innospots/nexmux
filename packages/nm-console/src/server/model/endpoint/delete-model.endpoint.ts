import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { ModelCompatService } from '../service/model-compat.service.js'

/** Delete a model entry */
export function registerDeleteModelEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.model.deleteModel',
    method: 'DELETE',
    path: '/api/d/models/:id',
    summary: 'Delete a model entry',
    tags: ['nexmux-console', 'model'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.model.delete', resource: NEXMUX_RESOURCE_CODES.providerManage },
    schema: {},
    handler: (request) => new ModelCompatService(runtime, runtime.forActor(actorOf(request))).delete(paramsOf(request).id ?? '')
  })
}
