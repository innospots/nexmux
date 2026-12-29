import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { discoverProviderModels } from '../../mock/providers.mock.js'
import { bodyOf } from '../../shared/endpoint-utils.js'

/** Discover provider models for quick onboarding (mock). */
export function registerDiscoverProviderModelsEndpoint(context: Context, _store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.discover-models',
    method: 'POST',
    path: '/api/d/ops/provider-discover-models',
    summary: 'Discover provider models for quick onboarding (mock)',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => discoverProviderModels(bodyOf(request))
  })
}
