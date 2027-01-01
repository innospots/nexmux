import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { authorizationOf } from '../../shared/endpoint-utils.js'
import { NexmuxSettingsService } from '../service/settings.service.js'

/** Replace the Pactor appearance & navigation document in framework Settings. */
export function registerSaveAppearanceSettingsEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.settings.save-appearance-settings',
    method: 'POST',
    path: '/api/d/appearance-settings',
    summary: 'Save appearance and navigation settings',
    tags: ['nexmux-console', 'settings'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.appearanceManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global settings' },
    audit: { action: 'nexmux.appearance.update', resource: NEXMUX_RESOURCE_CODES.appearanceManage },
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new NexmuxSettingsService(runtime).updateAppearance(request.body, authorizationOf(request))
  })
}
