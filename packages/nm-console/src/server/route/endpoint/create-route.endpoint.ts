import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf } from '../../shared/endpoint-utils.js'
import { RouteCompatService } from '../service/route-compat.service.js'

/** Create route draft. */
export function registerCreateRouteEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.create-route',
    method: 'POST',
    path: '/api/d/ops/route-create',
    summary: 'Create route draft',
    tags: ['nexmux-console', 'route'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.routeManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.route.create', resource: NEXMUX_RESOURCE_CODES.routeManage },
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new RouteCompatService(runtime, runtime.forActor(actorOf(request))).create(bodyOf(request))
  })
}
