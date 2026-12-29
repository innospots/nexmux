import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { setProviderStatus } from '../../mock/providers.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Disable provider (mock). */
export function registerDisableProviderEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.disable-provider',
    method: 'POST',
    path: '/api/d/ops/provider-disable',
    summary: 'Disable provider (mock)',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => setProviderStatus(store, codeOf(request), false)
  })
}
