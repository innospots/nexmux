import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'
import { RouteCompatService } from '../service/route-compat.service.js'

/** Rollback route to a historical version as a new published version. */
export function registerRollbackRouteEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.rollback-route',
    method: 'POST',
    path: '/api/d/routes/:code/rollback',
    summary: 'Rollback route',
    tags: ['nexmux-console', 'route'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.routePublish, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.route.rollback', resource: NEXMUX_RESOURCE_CODES.routePublish },
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new RouteCompatService(runtime, runtime.forActor(actorOf(request))).rollback(
        paramsOf(request).code ?? '',
        bodyOf(request),
        queryOf(request)
      )
  })
}
