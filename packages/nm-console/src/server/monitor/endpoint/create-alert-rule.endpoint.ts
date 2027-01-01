import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf } from '../../shared/endpoint-utils.js'
import { MonitorCompatService } from '../service/monitor-compat.service.js'

/** Create an alert rule. */
export function registerCreateAlertRuleEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.monitor.createAlertRule',
    method: 'POST',
    path: '/api/d/alert-rules',
    summary: 'Create an alert rule',
    tags: ['nexmux-console', 'monitor'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.settingsManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform alert evaluation data' },
    audit: { action: 'nexmux.alert-rule.create', resource: NEXMUX_RESOURCE_CODES.settingsManage },
    schema: { body: { type: 'object' } },
    handler: (request) => new MonitorCompatService(runtime, actorOf(request)).createRule(bodyOf(request))
  })
}
