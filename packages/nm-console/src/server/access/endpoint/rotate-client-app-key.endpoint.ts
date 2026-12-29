import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { rotateClientAppKey } from '../../mock/access.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Rotate client AppKey (mock). */
export function registerRotateClientAppKeyEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.rotate-client-app-key',
    method: 'POST',
    path: '/api/d/clients/:id/rotate-app-key',
    summary: 'Rotate client AppKey (mock)',
    tags: ['nexmux-console', 'access'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => rotateClientAppKey(store, paramsOf(request).id ?? "")
  })
}
