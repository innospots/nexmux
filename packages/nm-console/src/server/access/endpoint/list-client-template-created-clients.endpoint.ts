import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { listTemplateCreatedClients } from '../../mock/access.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** List template created clients. */
export function registerListClientTemplateCreatedClientsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.list-client-template-created-clients',
    method: 'GET',
    path: '/api/d/client-templates/:code/created-clients',
    summary: 'List template created clients',
    tags: ['nexmux-console', 'access'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => listTemplateCreatedClients(store, paramsOf(request).code ?? "")
  })
}
