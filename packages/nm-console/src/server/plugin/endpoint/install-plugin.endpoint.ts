import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf } from '../../shared/endpoint-utils.js'
import { PluginCompatService } from '../service/plugin-compat.service.js'

/** Install or upgrade a plugin from a whitelisted local directory or pinned NPM/Git source. */
export function registerInstallPluginEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.plugin.installPlugin',
    method: 'POST',
    path: '/api/d/plugins/install',
    summary: 'Install or upgrade a plugin artifact',
    tags: ['nexmux-console', 'plugin'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.pluginManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform plugin registry' },
    audit: { action: 'nexmux.plugin.install', resource: NEXMUX_RESOURCE_CODES.pluginManage },
    schema: { body: { type: 'object' } },
    handler: (request) => new PluginCompatService(runtime, actorOf(request)).installPlugin(bodyOf(request))
  })
}
