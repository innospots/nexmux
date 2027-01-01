import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { NexmuxSettingsService } from '../service/settings.service.js'

/** Read service settings through the framework Settings service. */
export function registerReadServiceSettingsEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.settings.read-service-settings',
    method: 'GET',
    path: '/api/d/service-settings',
    summary: 'Read service settings',
    tags: ['nexmux-console', 'settings'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.settingsView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global settings' },
    schema: {},
    handler: () => new NexmuxSettingsService(runtime).readServiceSettings()
  })
}
