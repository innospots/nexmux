import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf } from '../../shared/endpoint-utils.js'
import { ProviderCommandService } from '../service/provider-command.service.js'

/** Create a provider (template or custom). */
export function registerCreateProviderEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.create-provider',
    method: 'POST',
    path: '/api/d/ops/provider-create',
    summary: 'Create provider',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.provider.create', resource: NEXMUX_RESOURCE_CODES.providerManage },
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new ProviderCommandService(runtime, runtime.forActor(actorOf(request)), actorOf(request)).create(bodyOf(request))
  })
}
