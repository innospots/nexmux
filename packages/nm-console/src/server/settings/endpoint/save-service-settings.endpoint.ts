import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { authorizationOf } from '../../shared/endpoint-utils.js'
import { NexmuxSettingsService } from '../service/settings.service.js'

/** Update one or more service settings items and audit the change. */
export function registerSaveServiceSettingsEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.settings.save-service-settings',
    method: 'PUT',
    path: '/api/d/service-settings',
    summary: 'Update service settings',
    tags: ['nexmux-console', 'settings'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.settingsManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global settings' },
    audit: { action: 'nexmux.settings.update', resource: NEXMUX_RESOURCE_CODES.settingsManage },
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new NexmuxSettingsService(runtime).updateServiceSettings(request.body, authorizationOf(request))
  })
}
