import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf, paramsOf } from '../../shared/endpoint-utils.js'
import { ProviderCatalogService } from '../service/provider-catalog.service.js'

/** Check a single model ID availability for a provider. */
export function registerCheckProviderModelEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.check-model',
    method: 'POST',
    path: '/api/d/providers/:code/models-check',
    summary: 'Check a single model availability',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new ProviderCatalogService(runtime, runtime.forActor(actorOf(request))).checkModel(paramsOf(request).code ?? '', bodyOf(request))
  })
}
