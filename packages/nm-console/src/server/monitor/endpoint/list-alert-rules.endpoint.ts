import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf } from '../../shared/endpoint-utils.js'
import { MonitorCompatService } from '../service/monitor-compat.service.js'

/** List alert rules. */
export function registerListAlertRulesEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.monitor.listAlertRules',
    method: 'GET',
    path: '/api/d/alert-rules',
    summary: 'List alert rules',
    tags: ['nexmux-console', 'monitor'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.monitorView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform alert evaluation data' },
    schema: {},
    handler: (request) => new MonitorCompatService(runtime, actorOf(request)).listRules()
  })
}
