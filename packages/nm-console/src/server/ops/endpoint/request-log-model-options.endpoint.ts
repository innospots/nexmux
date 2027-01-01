import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf } from '../../shared/endpoint-utils.js'
import { OpsQueryService } from '../service/ops-query.service.js'

/** List request log filter options */
export function registerRequestLogModelOptionsEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.ops.requestLogModelOptions',
    method: 'GET',
    path: '/api/d/request-log-model-options',
    summary: 'List request log filter options',
    tags: ['nexmux-console', 'ops'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.opsView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global request logs' },
    schema: {},
    handler: (request) => new OpsQueryService(runtime, runtime.forActor(actorOf(request))).modelOptions()
  })
}
