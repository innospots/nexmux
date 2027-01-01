import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf, paramsOf } from '../../shared/endpoint-utils.js'
import { ProviderCatalogService } from '../service/provider-catalog.service.js'

/** Manually add a model ID to a provider catalog. */
export function registerAddProviderModelEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.add-provider-model',
    method: 'POST',
    path: '/api/d/providers/:code/models-add',
    summary: 'Manually add a model ID to provider catalog',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.provider.model.add', resource: NEXMUX_RESOURCE_CODES.providerManage },
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new ProviderCatalogService(runtime, runtime.forActor(actorOf(request))).addModel(paramsOf(request).code ?? '', bodyOf(request))
  })
}
