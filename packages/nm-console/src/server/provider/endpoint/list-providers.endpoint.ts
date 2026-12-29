import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { listProviders } from '../../mock/providers.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** List providers. */
export function registerListProvidersEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.list-providers',
    method: 'GET',
    path: '/api/d/providers',
    summary: 'List providers',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => listProviders(store, queryOf(request))
  })
}
