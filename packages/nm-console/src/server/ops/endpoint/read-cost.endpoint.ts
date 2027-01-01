import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { OpsQueryService } from '../service/ops-query.service.js'

/** Read cost record */
export function registerReadCostEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.ops.readCost',
    method: 'GET',
    path: '/api/d/costs/:id',
    summary: 'Read cost record',
    tags: ['nexmux-console', 'ops'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.usageView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global request logs' },
    schema: {},
    handler: (request) => new OpsQueryService(runtime, runtime.forActor(actorOf(request))).getCost(paramsOf(request).id ?? '')
  })
}
