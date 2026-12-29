import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { getProviderModelsView } from '../../mock/providers.mock.js'
import { paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Grouped provider model catalog view (all fetched models + selection state). */
export function registerListProviderModelsViewEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.list-provider-models-view',
    method: 'GET',
    path: '/api/d/providers/:code/models-view',
    summary: 'List provider model catalog grouped by series',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => getProviderModelsView(store, paramsOf(request).code ?? '', queryOf(request))
  })
}
