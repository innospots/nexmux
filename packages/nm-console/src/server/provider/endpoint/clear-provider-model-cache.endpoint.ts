import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { clearProviderModelCache } from '../../mock/providers.mock.js'
import { paramsOf } from '../../shared/endpoint-utils.js'

/** Clear cached upstream model catalog for a provider. */
export function registerClearProviderModelCacheEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.clear-provider-model-cache',
    method: 'POST',
    path: '/api/d/providers/:code/model-cache/clear',
    summary: 'Clear provider model catalog cache',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => clearProviderModelCache(store, paramsOf(request).code ?? '')
  })
}
