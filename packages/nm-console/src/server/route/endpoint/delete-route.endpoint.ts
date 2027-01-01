import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, codeOf } from '../../shared/endpoint-utils.js'
import { RouteCompatService } from '../service/route-compat.service.js'

/** Delete a route. */
export function registerDeleteRouteEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.delete-route',
    method: 'POST',
    path: '/api/d/ops/route-delete',
    summary: 'Delete route',
    tags: ['nexmux-console', 'route'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.routeManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.route.delete', resource: NEXMUX_RESOURCE_CODES.routeManage },
    schema: {},
    handler: (request) =>
      new RouteCompatService(runtime, runtime.forActor(actorOf(request))).delete(codeOf(request))
  })
}
