import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { detectProviderProtocol } from '../../mock/providers.mock.js'
import { bodyOf } from '../../shared/endpoint-utils.js'

/** Detect provider protocol from Base URL (mock). */
export function registerDetectProviderProtocolEndpoint(context: Context, _store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.detect-protocol',
    method: 'POST',
    path: '/api/d/ops/provider-detect-protocol',
    summary: 'Detect provider protocol from Base URL (mock)',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => detectProviderProtocol(bodyOf(request))
  })
}
