import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { bodyOf } from '../../shared/endpoint-utils.js'
import { quickTestProvider } from '../service/provider-probe.js'

/** Quickly validate Base URL, protocol, API key and model. */
export function registerQuickTestProviderEndpoint(context: Context, _runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.quick-test',
    method: 'POST',
    path: '/api/d/ops/provider-quick-test',
    summary: 'Quick test provider connection, key and model',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: { body: { type: 'object' } },
    handler: (request) => quickTestProvider(bodyOf(request))
  })
}
