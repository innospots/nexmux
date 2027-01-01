import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { ProviderViewService } from '../service/provider-view.service.js'

/** Read a provider with models, credentials mask and route references. */
export function registerReadProviderEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.read-provider',
    method: 'GET',
    path: '/api/d/providers/:code',
    summary: 'Read a provider',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: {},
    handler: (request) =>
      new ProviderViewService(runtime, runtime.forActor(actorOf(request))).getByCode(paramsOf(request).code ?? '')
  })
}
