import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { setTemplateStatus } from '../../mock/access.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Disable client template (mock). */
export function registerDisableClientTemplateEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.disable-client-template',
    method: 'POST',
    path: '/api/d/client-templates/:id/disable',
    summary: 'Disable client template (mock)',
    tags: ['nexmux-console', 'access'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => setTemplateStatus(store, paramsOf(request).id ?? "", false)
  })
}
