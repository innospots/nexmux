import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { fetchProviderIcon } from '../../mock/providers.mock.js'
import { bodyOf } from '../../shared/endpoint-utils.js'

/** Resolve a built-in provider icon from the Base URL (mock). */
export function registerFetchProviderIconEndpoint(context: Context, _store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.fetch-icon',
    method: 'POST',
    path: '/api/d/ops/provider-fetch-icon',
    summary: 'Resolve provider icon from Base URL (mock)',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => fetchProviderIcon(bodyOf(request))
  })
}
