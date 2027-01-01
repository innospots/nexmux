import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { NexmuxSettingsService } from '../service/settings.service.js'

/** Read Pactor appearance & navigation settings from framework Settings. */
export function registerReadAppearanceSettingsEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.settings.read-appearance-settings',
    method: 'GET',
    path: '/api/d/appearance-settings',
    summary: 'Read appearance and navigation settings',
    tags: ['nexmux-console', 'settings'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.settingsView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global settings' },
    schema: {},
    handler: () => new NexmuxSettingsService(runtime).readAppearance()
  })
}
