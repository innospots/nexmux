import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { ProviderDiagnosticsService } from '../service/provider-diagnostics.service.js'

/** Diagnose existing providers whose plugin adapter is unavailable after plugin disable/uninstall. */
export function registerProviderDiagnosticsEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.diagnostics',
    method: 'GET',
    path: '/api/d/provider-diagnostics',
    summary: 'Diagnose provider adapter availability',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global provider diagnostics' },
    schema: {},
    handler: () => new ProviderDiagnosticsService(runtime).diagnose()
  })
}
