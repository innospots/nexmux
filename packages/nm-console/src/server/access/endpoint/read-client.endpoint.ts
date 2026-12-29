import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { getClient } from '../../mock/access.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Read a client. */
export function registerReadClientEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.read-client',
    method: 'GET',
    path: '/api/d/clients/:code',
    summary: 'Read a client',
    tags: ['nexmux-console', 'access'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => getClient(store, paramsOf(request).code ?? "")
  })
}
