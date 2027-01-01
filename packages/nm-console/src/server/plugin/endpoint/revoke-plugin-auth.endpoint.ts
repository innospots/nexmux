import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf, paramsOf } from '../../shared/endpoint-utils.js'
import { PluginCompatService } from '../service/plugin-compat.service.js'

/** Revoke plugin OAuth tokens and reset the instance to NEEDS_AUTH. */
export function registerRevokePluginAuthEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.plugin.revokeAuth',
    method: 'POST',
    path: '/api/d/plugins/:id/revoke',
    summary: 'Revoke plugin authorization',
    tags: ['nexmux-console', 'plugin'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.pluginManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform plugin registry' },
    audit: { action: 'nexmux.plugin.auth.revoke', resource: NEXMUX_RESOURCE_CODES.pluginManage },
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new PluginCompatService(runtime, actorOf(request)).revokeAuth(paramsOf(request).id ?? '', bodyOf(request))
  })
}
