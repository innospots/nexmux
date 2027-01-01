import type { Context } from 'cordis'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { registerReadAppearanceSettingsEndpoint } from './read-appearance-settings.endpoint.js'
import { registerReadServiceSettingsEndpoint } from './read-service-settings.endpoint.js'
import { registerSaveAppearanceSettingsEndpoint } from './save-appearance-settings.endpoint.js'
import { registerSaveServiceSettingsEndpoint } from './save-service-settings.endpoint.js'

/** Register all settings endpoints (one route per endpoint file). */
export function registerSettingsEndpoints(context: Context, runtime: ConsoleRuntime): void {
  registerReadServiceSettingsEndpoint(context, runtime)
  registerSaveServiceSettingsEndpoint(context, runtime)
  registerReadAppearanceSettingsEndpoint(context, runtime)
  registerSaveAppearanceSettingsEndpoint(context, runtime)
}
