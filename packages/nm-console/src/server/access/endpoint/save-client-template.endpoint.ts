import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { updateTemplate } from '../../mock/access.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Update client template (mock). */
export function registerSaveClientTemplateEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.save-client-template',
    method: 'PUT',
    path: '/api/d/client-templates/:id',
    summary: 'Update client template (mock)',
    tags: ['nexmux-console', 'access'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => updateTemplate(store, paramsOf(request).id ?? "", bodyOf(request))
  })
}
