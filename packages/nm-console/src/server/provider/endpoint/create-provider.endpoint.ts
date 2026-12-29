import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { createProvider } from '../../mock/providers.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Create provider (mock). */
export function registerCreateProviderEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.create-provider',
    method: 'POST',
    path: '/api/d/ops/provider-create',
    summary: 'Create provider (mock)',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => createProvider(store, bodyOf(request))
  })
}
