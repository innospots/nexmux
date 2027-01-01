import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf, paramsOf } from '../../shared/endpoint-utils.js'
import { ProviderCatalogService } from '../service/provider-catalog.service.js'

/** Save per-model settings (limits, pricing, protocol, prompt, headers). */
export function registerSaveProviderModelSettingsEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.save-provider-model-settings',
    method: 'POST',
    path: '/api/d/providers/:code/models-settings',
    summary: 'Save provider model settings',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.provider.model.settings', resource: NEXMUX_RESOURCE_CODES.providerManage },
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new ProviderCatalogService(runtime, runtime.forActor(actorOf(request))).saveModelSettings(paramsOf(request).code ?? '', bodyOf(request))
  })
}
