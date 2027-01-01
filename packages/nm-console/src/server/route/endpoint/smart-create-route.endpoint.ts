import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf } from '../../shared/endpoint-utils.js'
import { RouteSmartService } from '../service/route-smart.service.js'

/** Create a route draft from a natural-language prompt. */
export function registerSmartCreateRouteEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.smart-create',
    method: 'POST',
    path: '/api/d/ops/route-smart-create',
    summary: 'Smart create route draft',
    tags: ['nexmux-console', 'route'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.routeManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.route.smart-create', resource: NEXMUX_RESOURCE_CODES.routeManage },
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new RouteSmartService(runtime, runtime.forActor(actorOf(request))).smartCreate(bodyOf(request))
  })
}
