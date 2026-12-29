import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { pullProviderModels } from '../../mock/providers.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Pull upstream provider models. */
export function registerPullProviderModelsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.pull-provider-models',
    method: 'GET',
    path: '/api/d/providers/:code/pull-models',
    summary: 'Pull upstream provider models',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => {
      const query = queryOf(request)
      const refresh = query.refresh === true || query.refresh === 'true' || query.refresh === '1'
      return pullProviderModels(store, paramsOf(request).code ?? '', { refresh })
    }
  })
}
