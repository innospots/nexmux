import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf } from '../../shared/endpoint-utils.js'
import { PluginCompatService } from '../service/plugin-compat.service.js'

/** Compare loaded plugin artifacts with plugins.lock.yaml for multi-node drift diagnostics. */
export function registerLockDiagnosticsPluginEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.plugin.lockDiagnostics',
    method: 'GET',
    path: '/api/d/plugins/lock',
    summary: 'Plugin lock drift diagnostics',
    tags: ['nexmux-console', 'plugin'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.pluginView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform plugin registry' },
    schema: {},
    handler: (request) => new PluginCompatService(runtime, actorOf(request)).lockDiagnostics()
  })
}
