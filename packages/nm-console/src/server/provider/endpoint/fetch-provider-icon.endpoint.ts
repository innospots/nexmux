import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { bodyOf } from '../../shared/endpoint-utils.js'
import { fetchProviderIcon } from '../service/provider-probe.js'

/** Resolve a built-in provider icon from the Base URL. */
export function registerFetchProviderIconEndpoint(context: Context, _runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.fetch-icon',
    method: 'POST',
    path: '/api/d/ops/provider-fetch-icon',
    summary: 'Resolve provider icon from Base URL',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: { body: { type: 'object' } },
    handler: (request) => fetchProviderIcon(bodyOf(request))
  })
}
