import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { ModelCompatService } from '../service/model-compat.service.js'

/** Read a model */
export function registerReadModelEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.model.readModel',
    method: 'GET',
    path: '/api/d/models/:code',
    summary: 'Read a model',
    tags: ['nexmux-console', 'model'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.modelView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: {},
    handler: (request) => new ModelCompatService(runtime, runtime.forActor(actorOf(request))).get(paramsOf(request).code ?? '')
  })
}
