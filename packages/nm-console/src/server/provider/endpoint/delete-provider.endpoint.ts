import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, codeOf } from '../../shared/endpoint-utils.js'
import { ProviderCommandService } from '../service/provider-command.service.js'

/** Delete a provider after reference checks. */
export function registerDeleteProviderEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.delete-provider',
    method: 'POST',
    path: '/api/d/ops/provider-delete',
    summary: 'Delete provider',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.provider.delete', resource: NEXMUX_RESOURCE_CODES.providerManage, targetId: 'query.code' },
    schema: {},
    handler: (request) =>
      new ProviderCommandService(runtime, runtime.forActor(actorOf(request)), actorOf(request)).delete(codeOf(request))
  })
}
