import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { rotateClientAppKeyById } from '../../mock/access.mock.js'
import { paramsOf } from '../../shared/endpoint-utils.js'

/** Rotate a specific AppKey secret (mock). */
export function registerRotateClientAppKeyByIdEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.rotate-client-app-key-by-id',
    method: 'POST',
    path: '/api/d/clients/:id/app-keys/:keyId/rotate',
    summary: 'Rotate one client AppKey (mock)',
    tags: ['nexmux-console', 'access'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => {
      const params = paramsOf(request)
      return rotateClientAppKeyById(store, params.id ?? '', params.keyId ?? '')
    }
  })
}
