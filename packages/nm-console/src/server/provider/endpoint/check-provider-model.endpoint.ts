import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { checkProviderModel } from '../../mock/providers.mock.js'
import { bodyOf, paramsOf } from '../../shared/endpoint-utils.js'

/** Check a single model ID availability for a provider (mock). */
export function registerCheckProviderModelEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.check-model',
    method: 'POST',
    path: '/api/d/providers/:code/models-check',
    summary: 'Check a single model availability (mock)',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => checkProviderModel(store, paramsOf(request).code ?? '', bodyOf(request))
  })
}
