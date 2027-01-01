import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf, paramsOf } from '../../shared/endpoint-utils.js'
import { MonitorCompatService } from '../service/monitor-compat.service.js'

/** Update an alert rule. */
export function registerUpdateAlertRuleEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.monitor.updateAlertRule',
    method: 'PUT',
    path: '/api/d/alert-rules/:id',
    summary: 'Update an alert rule',
    tags: ['nexmux-console', 'monitor'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.settingsManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform alert evaluation data' },
    audit: { action: 'nexmux.alert-rule.update', resource: NEXMUX_RESOURCE_CODES.settingsManage },
    schema: { body: { type: 'object' } },
    handler: (request) => new MonitorCompatService(runtime, actorOf(request)).updateRule(paramsOf(request).id ?? '', bodyOf(request))
  })
}
