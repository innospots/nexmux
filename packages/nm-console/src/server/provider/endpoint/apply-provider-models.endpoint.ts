import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { applyPulledModels } from '../../mock/providers.mock.js'
import { bodyOf, paramsOf } from '../../shared/endpoint-utils.js'

/** Apply pulled models (all or dynamically selected subset) to a provider. */
export function registerApplyProviderModelsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.apply-provider-models',
    method: 'POST',
    path: '/api/d/providers/:code/pull-models/apply',
    summary: 'Apply pulled models to a provider',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => applyPulledModels(store, paramsOf(request).code ?? '', bodyOf(request))
  })
}
