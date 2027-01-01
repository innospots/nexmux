import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf, paramsOf } from '../../shared/endpoint-utils.js'
import { ProviderCatalogService } from '../service/provider-catalog.service.js'

/** Apply pulled models (all or selected subset) to a provider. */
export function registerApplyProviderModelsEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.apply-provider-models',
    method: 'POST',
    path: '/api/d/providers/:code/pull-models/apply',
    summary: 'Apply pulled models to a provider',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.provider.models.apply', resource: NEXMUX_RESOURCE_CODES.providerManage },
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new ProviderCatalogService(runtime, runtime.forActor(actorOf(request))).applyPulled(paramsOf(request).code ?? '', bodyOf(request))
  })
}
