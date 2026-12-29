import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { setClientStatus } from '../../mock/access.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Enable client (mock). */
export function registerEnableClientEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.enable-client',
    method: 'POST',
    path: '/api/d/clients/:id/enable',
    summary: 'Enable client (mock)',
    tags: ['nexmux-console', 'access'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => setClientStatus(store, paramsOf(request).id ?? "", true)
  })
}
