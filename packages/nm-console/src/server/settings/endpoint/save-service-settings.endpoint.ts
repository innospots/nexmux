import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { updateServiceSettings } from '../../mock/settings.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Update service settings (mock). */
export function registerSaveServiceSettingsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.settings.save-service-settings',
    method: 'PUT',
    path: '/api/d/service-settings',
    summary: 'Update service settings (mock)',
    tags: ['nexmux-console', 'settings'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => updateServiceSettings(store, bodyOf(request))
  })
}
