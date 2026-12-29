import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { readServiceSettings } from '../../mock/settings.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Read service settings. */
export function registerReadServiceSettingsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.settings.read-service-settings',
    method: 'GET',
    path: '/api/d/service-settings',
    summary: 'Read service settings',
    tags: ['nexmux-console', 'settings'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => readServiceSettings(store)
  })
}
