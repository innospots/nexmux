import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { testProviderModels } from '../../mock/providers.mock.js'
import { bodyOf, paramsOf } from '../../shared/endpoint-utils.js'

/** Test selected (or requested) models for a provider. */
export function registerTestProviderModelsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.test-provider-models',
    method: 'POST',
    path: '/api/d/providers/:code/models-test',
    summary: 'Test provider models (mock)',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => testProviderModels(store, paramsOf(request).code ?? '', bodyOf(request))
  })
}
