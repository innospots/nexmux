import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { createTemplate } from '../../mock/access.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Create client template (mock). */
export function registerCreateClientTemplateEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.create-client-template',
    method: 'POST',
    path: '/api/d/client-templates',
    summary: 'Create client template (mock)',
    tags: ['nexmux-console', 'access'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => createTemplate(store, bodyOf(request))
  })
}
