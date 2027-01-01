import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { ProviderCatalogService } from '../service/provider-catalog.service.js'

/** Clear cached upstream model catalog for a provider. */
export function registerClearProviderModelCacheEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.clear-provider-model-cache',
    method: 'POST',
    path: '/api/d/providers/:code/model-cache/clear',
    summary: 'Clear provider model catalog cache',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: {},
    handler: (request) =>
      new ProviderCatalogService(runtime, runtime.forActor(actorOf(request))).clearCache(paramsOf(request).code ?? '')
  })
}
