import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf } from '../../shared/endpoint-utils.js'
import { RouteMemberOptionsService } from '../service/route-member-options.service.js'

/** List provider model instances available as route members. */
export function registerListRouteMemberOptionsEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.list-route-member-options',
    method: 'GET',
    path: '/api/d/route-member-options',
    summary: 'List route member model options',
    tags: ['nexmux-console', 'route'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.routeView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: {},
    handler: (request) => new RouteMemberOptionsService(runtime.forActor(actorOf(request))).list()
  })
}
