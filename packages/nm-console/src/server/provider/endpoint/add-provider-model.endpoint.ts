import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { addProviderModel } from '../../mock/providers.mock.js'
import { bodyOf, paramsOf } from '../../shared/endpoint-utils.js'

/** Manually add a model ID to a provider catalog. */
export function registerAddProviderModelEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.add-provider-model',
    method: 'POST',
    path: '/api/d/providers/:code/models-add',
    summary: 'Manually add a model ID to provider catalog',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => addProviderModel(store, paramsOf(request).code ?? '', bodyOf(request))
  })
}
