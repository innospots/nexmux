import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { paramsOf } from '../../shared/endpoint-utils.js'
import { ProviderTemplateService } from '../service/provider-template.service.js'

/** Read one provider template supplied by enabled plugins. */
export function registerReadProviderTemplateEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.read-provider-template',
    method: 'GET',
    path: '/api/d/provider-templates/:code',
    summary: 'Read a provider onboarding template',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global template registry' },
    schema: {},
    handler: (request) => new ProviderTemplateService(runtime).getByCode(paramsOf(request).code ?? '')
  })
}
