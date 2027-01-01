import type { ConsoleRuntime } from '../../runtime/console-runtime.js'

/** Reports whether existing providers still resolve an active built-in or plugin adapter. */
export class ProviderDiagnosticsService {
  constructor(private readonly runtime: ConsoleRuntime) {}

  async diagnose(): Promise<Record<string, unknown>> {
    const listed = await this.runtime.forActor('system').providerQuery.list({ page: 1, pageSize: 200 })
    const providers = listed.items.map((provider) => {
      const advanced = (provider.advanced ?? {}) as Record<string, unknown>
      return {
        code: provider.code,
        name: provider.name,
        protocol: provider.protocol,
        adapterId: typeof advanced.adapterId === 'string' && advanced.adapterId !== '' ? advanced.adapterId : null,
        sourceTemplate: provider.sourceTemplate ?? null
      }
    })
    const registry = this.runtime.pluginRegistry()
    if (registry?.providerAdapterDiagnostics === undefined) {
      return {
        registryAvailable: false,
        checked: providers.length,
        unavailable: 0,
        missingProviders: [],
        missingProtocols: [],
        items: [],
        adapters: []
      }
    }
    return {
      registryAvailable: true,
      ...registry.providerAdapterDiagnostics(providers)
    }
  }
}
