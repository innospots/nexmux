import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf, paramsOf } from '../../shared/endpoint-utils.js'
import { ProviderCatalogService } from '../service/provider-catalog.service.js'

/** Test selected (or requested) models for a provider. */
export function registerTestProviderModelsEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.test-provider-models',
    method: 'POST',
    path: '/api/d/providers/:code/models-test',
    summary: 'Test provider models',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new ProviderCatalogService(runtime, runtime.forActor(actorOf(request))).testModels(paramsOf(request).code ?? '', bodyOf(request))
  })
}
