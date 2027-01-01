import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf, codeOf } from '../../shared/endpoint-utils.js'
import { RouteCompatService } from '../service/route-compat.service.js'

/** Save route draft. */
export function registerSaveRouteEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.save-route',
    method: 'POST',
    path: '/api/d/ops/route-save',
    summary: 'Save route draft',
    tags: ['nexmux-console', 'route'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.routeManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.route.update', resource: NEXMUX_RESOURCE_CODES.routeManage },
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new RouteCompatService(runtime, runtime.forActor(actorOf(request))).update(codeOf(request), bodyOf(request))
  })
}
