import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { RouteCompatService } from '../service/route-compat.service.js'

/** Simulate route selection without calling upstreams. */
export function registerSimulateRouteEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.simulate-route',
    method: 'POST',
    path: '/api/d/routes/:code/simulate',
    summary: 'Simulate route selection',
    tags: ['nexmux-console', 'route'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.routeView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new RouteCompatService(runtime, runtime.forActor(actorOf(request))).simulate(paramsOf(request).code ?? '')
  })
}
