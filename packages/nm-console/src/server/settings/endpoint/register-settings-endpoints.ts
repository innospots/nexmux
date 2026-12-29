import type { Context } from 'cordis'
import type { MockStore } from '../../mock/store.js'
import { registerReadServiceSettingsEndpoint } from './read-service-settings.endpoint.js'
import { registerSaveServiceSettingsEndpoint } from './save-service-settings.endpoint.js'
import { registerReadAppearanceSettingsEndpoint } from './read-appearance-settings.endpoint.js'
import { registerSaveAppearanceSettingsEndpoint } from './save-appearance-settings.endpoint.js'

/** Register all settings mock endpoints (one route per endpoint file). */
export function registerSettingsEndpoints(context: Context, store: MockStore): void {
  registerReadServiceSettingsEndpoint(context, store)
  registerSaveServiceSettingsEndpoint(context, store)
  registerReadAppearanceSettingsEndpoint(context, store)
  registerSaveAppearanceSettingsEndpoint(context, store)
}
