import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { queryOf } from '../../shared/endpoint-utils.js'
import { ProviderTemplateService } from '../service/provider-template.service.js'

/** List provider templates supplied by enabled plugins (empty without plugins). */
export function registerListProviderTemplatesEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.list-provider-templates',
    method: 'GET',
    path: '/api/d/provider-templates',
    summary: 'List provider onboarding templates',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global template registry' },
    schema: {},
    handler: (request) => new ProviderTemplateService(runtime).list(queryOf(request))
  })
}
