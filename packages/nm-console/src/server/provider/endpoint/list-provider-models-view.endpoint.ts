import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'
import { ProviderCatalogService } from '../service/provider-catalog.service.js'

/** Grouped provider model catalog view. */
export function registerListProviderModelsViewEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.list-provider-models-view',
    method: 'GET',
    path: '/api/d/providers/:code/models-view',
    summary: 'List provider model catalog grouped by series',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: {},
    handler: (request) =>
      new ProviderCatalogService(runtime, runtime.forActor(actorOf(request))).modelsView(paramsOf(request).code ?? '', queryOf(request))
  })
}
