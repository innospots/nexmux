import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { updateAppearanceSettings } from '../../mock/settings.mock.js'
import { bodyOf } from '../../shared/endpoint-utils.js'

/** Save Pactor appearance & navigation settings. */
export function registerSaveAppearanceSettingsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.settings.save-appearance-settings',
    method: 'POST',
    path: '/api/d/appearance-settings',
    summary: 'Save appearance and navigation settings',
    tags: ['nexmux-console', 'settings'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => updateAppearanceSettings(store, bodyOf(request))
  })
}
