import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { quickTestProvider } from '../../mock/providers.mock.js'
import { bodyOf } from '../../shared/endpoint-utils.js'

/** Quick validate Base URL, protocol, API key and model (mock). */
export function registerQuickTestProviderEndpoint(context: Context, _store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.quick-test',
    method: 'POST',
    path: '/api/d/ops/provider-quick-test',
    summary: 'Quick test provider connection, key and model (mock)',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => quickTestProvider(bodyOf(request))
  })
}
