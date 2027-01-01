import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, queryOf } from '../../shared/endpoint-utils.js'
import { RouteMonitorService } from '../service/route-monitor.service.js'

/** Real-time route monitoring snapshot (MEMORY_FIRST or DB fallback). */
export function registerReadRouteMonitorLiveEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.read-route-monitor-live',
    method: 'GET',
    path: '/api/d/route-monitor-live',
    summary: 'Read real-time route monitoring snapshot',
    tags: ['nexmux-console', 'monitor', 'live'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.monitorView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global request logs' },
    schema: {},
    handler: (request) =>
      new RouteMonitorService(runtime, runtime.forActor(actorOf(request))).live(queryOf(request))
  })
}
