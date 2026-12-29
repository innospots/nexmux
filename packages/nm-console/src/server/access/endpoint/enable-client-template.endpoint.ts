import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { setTemplateStatus } from '../../mock/access.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Enable client template (mock). */
export function registerEnableClientTemplateEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.enable-client-template',
    method: 'POST',
    path: '/api/d/client-templates/:id/enable',
    summary: 'Enable client template (mock)',
    tags: ['nexmux-console', 'access'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => setTemplateStatus(store, paramsOf(request).id ?? "", true)
  })
}
