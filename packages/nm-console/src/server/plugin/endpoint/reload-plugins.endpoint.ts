import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf } from '../../shared/endpoint-utils.js'
import { PluginCompatService } from '../service/plugin-compat.service.js'

/** Reload plugins from disk after install/upgrade/uninstall. */
export function registerReloadPluginsEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.plugin.reloadPlugins',
    method: 'POST',
    path: '/api/d/plugins/reload',
    summary: 'Reload plugins from the plugins directory',
    tags: ['nexmux-console', 'plugin'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.pluginManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform plugin registry' },
    audit: { action: 'nexmux.plugin.reload', resource: NEXMUX_RESOURCE_CODES.pluginManage },
    schema: {},
    handler: (request) => new PluginCompatService(runtime, actorOf(request)).reloadPlugins()
  })
}
