import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, codeOf } from '../../shared/endpoint-utils.js'
import { RouteCompatService } from '../service/route-compat.service.js'

/** Enable route. */
export function registerEnableRouteEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.enable-route',
    method: 'POST',
    path: '/api/d/ops/route-enable',
    summary: 'Enable route',
    tags: ['nexmux-console', 'route'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.routeManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.route.enable', resource: NEXMUX_RESOURCE_CODES.routeManage },
    schema: {},
    handler: (request) =>
      new RouteCompatService(runtime, runtime.forActor(actorOf(request))).setStatus(codeOf(request), 'ENABLED')
  })
}
