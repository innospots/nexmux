import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'
import { ProviderCatalogService } from '../service/provider-catalog.service.js'

/** Pull the upstream model catalog (with short TTL cache). */
export function registerPullProviderModelsEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.pull-provider-models',
    method: 'GET',
    path: '/api/d/providers/:code/pull-models',
    summary: 'Pull upstream provider models',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: {},
    handler: (request) => {
      const query = queryOf(request)
      const refresh = query.refresh === true || query.refresh === 'true' || query.refresh === '1'
      return new ProviderCatalogService(runtime, runtime.forActor(actorOf(request))).pull(paramsOf(request).code ?? '', { refresh })
    }
  })
}
