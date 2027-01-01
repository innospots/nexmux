import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { PluginCompatService } from '../service/plugin-compat.service.js'

/** Enable a plugin. */
export function registerEnablePluginEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.plugin.enablePlugin',
    method: 'POST',
    path: '/api/d/plugins/:id/enable',
    summary: 'Enable a plugin',
    tags: ['nexmux-console', 'plugin'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.pluginManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform plugin registry' },
    audit: { action: 'nexmux.plugin.enable', resource: NEXMUX_RESOURCE_CODES.pluginManage },
    schema: { body: { type: 'object' } },
    handler: (request) => new PluginCompatService(runtime, actorOf(request)).setStatus(paramsOf(request).id ?? '', 'ENABLED')
  })
}
