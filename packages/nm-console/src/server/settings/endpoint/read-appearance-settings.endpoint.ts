import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { readAppearanceSettings } from '../../mock/settings.mock.js'

/** Read Pactor appearance & navigation settings. */
export function registerReadAppearanceSettingsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.settings.read-appearance-settings',
    method: 'GET',
    path: '/api/d/appearance-settings',
    summary: 'Read appearance and navigation settings',
    tags: ['nexmux-console', 'settings'],
    access: { type: 'public' },
    schema: {},
    handler: () => readAppearanceSettings(store)
  })
}
