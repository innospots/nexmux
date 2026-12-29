import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { saveProviderModelSettings } from '../../mock/providers.mock.js'
import { bodyOf, paramsOf } from '../../shared/endpoint-utils.js'

/** Save per-model settings (alias, limits, pricing, protocol, prompt, headers). */
export function registerSaveProviderModelSettingsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.save-provider-model-settings',
    method: 'POST',
    path: '/api/d/providers/:code/models-settings',
    summary: 'Save provider model settings',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => saveProviderModelSettings(store, paramsOf(request).code ?? '', bodyOf(request))
  })
}
