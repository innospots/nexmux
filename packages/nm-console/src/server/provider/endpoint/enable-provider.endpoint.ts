import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, codeOf } from '../../shared/endpoint-utils.js'
import { ProviderCommandService } from '../service/provider-command.service.js'

/** Enable a provider. */
export function registerEnableProviderEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.enable-provider',
    method: 'POST',
    path: '/api/d/ops/provider-enable',
    summary: 'Enable provider',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.provider.enable', resource: NEXMUX_RESOURCE_CODES.providerManage },
    schema: {},
    handler: (request) =>
      new ProviderCommandService(runtime, runtime.forActor(actorOf(request)), actorOf(request)).setStatus(codeOf(request), 'ENABLED')
  })
}
