import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { testProviderConnection } from '../../mock/providers.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Mock provider connection test. */
export function registerConnectionTestProviderEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.connection-test-provider',
    method: 'POST',
    path: '/api/d/ops/provider-connection-test',
    summary: 'Mock provider connection test',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    responseMode: 'native',
    schema: {},
    handler: (request) => testProviderConnection(store, codeOf(request))
  })
}
