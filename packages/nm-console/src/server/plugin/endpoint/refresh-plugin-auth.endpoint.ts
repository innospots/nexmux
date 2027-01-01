import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf, paramsOf } from '../../shared/endpoint-utils.js'
import { PluginCompatService } from '../service/plugin-compat.service.js'

/** Refresh OAuth tokens for an authorized plugin. */
export function registerRefreshPluginAuthEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.plugin.refreshAuth',
    method: 'POST',
    path: '/api/d/plugins/:id/refresh',
    summary: 'Refresh plugin OAuth tokens',
    tags: ['nexmux-console', 'plugin'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.pluginManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform plugin registry' },
    audit: { action: 'nexmux.plugin.auth.refresh', resource: NEXMUX_RESOURCE_CODES.pluginManage },
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new PluginCompatService(runtime, actorOf(request)).refreshAuth(paramsOf(request).id ?? '', bodyOf(request))
  })
}
