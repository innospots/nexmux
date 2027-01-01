import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf } from '../../shared/endpoint-utils.js'
import { ModelCompatService } from '../service/model-compat.service.js'

/** Create a model entry */
export function registerCreateModelEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.model.createModel',
    method: 'POST',
    path: '/api/d/ops/model-create',
    summary: 'Create a model entry',
    tags: ['nexmux-console', 'model'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.model.create', resource: NEXMUX_RESOURCE_CODES.providerManage },
    schema: { body: { type: 'object' } },
    successStatus: 201,
    handler: (request) => new ModelCompatService(runtime, runtime.forActor(actorOf(request))).create(bodyOf(request))
  })
}
