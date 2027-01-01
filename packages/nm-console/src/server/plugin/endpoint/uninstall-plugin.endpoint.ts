import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { PluginCompatService } from '../service/plugin-compat.service.js'

/** Uninstall a plugin artifact and remove its instance state. */
export function registerUninstallPluginEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.plugin.uninstallPlugin',
    method: 'POST',
    path: '/api/d/plugins/:id/uninstall',
    summary: 'Uninstall a plugin',
    tags: ['nexmux-console', 'plugin'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.pluginManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform plugin registry' },
    audit: { action: 'nexmux.plugin.uninstall', resource: NEXMUX_RESOURCE_CODES.pluginManage },
    schema: {},
    handler: (request) => new PluginCompatService(runtime, actorOf(request)).uninstallPlugin(paramsOf(request).id ?? '')
  })
}
