import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { PluginCompatService } from '../service/plugin-compat.service.js'

/** Plugin diagnostics. */
export function registerDiagnosticsPluginEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.plugin.diagnosticsPlugin',
    method: 'GET',
    path: '/api/d/plugins/:id/diagnostics',
    summary: 'Plugin diagnostics',
    tags: ['nexmux-console', 'plugin'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.pluginView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform plugin registry' },
    schema: {},
    handler: (request) => new PluginCompatService(runtime, actorOf(request)).diagnostics(paramsOf(request).id ?? '')
  })
}
