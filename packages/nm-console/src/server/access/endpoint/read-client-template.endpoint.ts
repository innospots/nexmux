import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { getTemplate } from '../../mock/access.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Read a client template. */
export function registerReadClientTemplateEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.read-client-template',
    method: 'GET',
    path: '/api/d/client-templates/:code',
    summary: 'Read a client template',
    tags: ['nexmux-console', 'access'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => getTemplate(store, paramsOf(request).code ?? "")
  })
}
