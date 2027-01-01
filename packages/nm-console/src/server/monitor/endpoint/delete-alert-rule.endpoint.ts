import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { MonitorCompatService } from '../service/monitor-compat.service.js'

/** Delete an alert rule. */
export function registerDeleteAlertRuleEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.monitor.deleteAlertRule',
    method: 'DELETE',
    path: '/api/d/alert-rules/:id',
    summary: 'Delete an alert rule',
    tags: ['nexmux-console', 'monitor'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.settingsManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform alert evaluation data' },
    audit: { action: 'nexmux.alert-rule.delete', resource: NEXMUX_RESOURCE_CODES.settingsManage },
    schema: {},
    handler: (request) => new MonitorCompatService(runtime, actorOf(request)).deleteRule(paramsOf(request).id ?? '')
  })
}
