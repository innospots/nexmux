import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { createClientAppKey } from '../../mock/access.mock.js'
import { bodyOf, paramsOf } from '../../shared/endpoint-utils.js'

/** Allocate a new AppKey for a client/gateway (mock). */
export function registerCreateClientAppKeyEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.create-client-app-key',
    method: 'POST',
    path: '/api/d/clients/:id/app-keys',
    summary: 'Create client AppKey (mock)',
    tags: ['nexmux-console', 'access'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => createClientAppKey(store, paramsOf(request).id ?? '', bodyOf(request))
  })
}
