import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { bodyOf } from '../../shared/endpoint-utils.js'
import { discoverProviderModels } from '../service/provider-probe.js'

/** Discover provider models for quick onboarding. */
export function registerDiscoverProviderModelsEndpoint(context: Context, _runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.discover-models',
    method: 'POST',
    path: '/api/d/ops/provider-discover-models',
    summary: 'Discover provider models for quick onboarding',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: { body: { type: 'object' } },
    handler: (request) => discoverProviderModels(bodyOf(request))
  })
}
