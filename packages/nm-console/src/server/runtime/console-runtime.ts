import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import type { AuditService, SettingsService } from '@comlino/console'
import type { DatabaseService } from '@comlino/core/database'
import {
  AppKeySecretHasher,
  ClientAppKeyService,
  ClientOnboardingService,
  ClientService,
  ClientTemplateService,
  ConfigSnapshotBuilder,
  CredentialCipher,
  DetailLogStore,
  MetricAggregateService,
  ModelCatalogService,
  PricingService,
  ProviderCredentialService,
  ProviderLifecycleService,
  ProviderModelService,
  ProviderQueryService,
  RequestLogService,
  RollupService,
  RouteService
} from '@nexmux/nm-core'
import { ConfigSnapshotCache } from './config-snapshot.cache.js'
import { ShortTtlCache } from './short-cache.js'
import type { RuntimeDebugChannel } from '../debug/service/debug.service.js'

export interface ProviderCatalogCacheEntry {
  items: Array<{ id: string; name: string; local: '已存在' | '新增'; enabled?: boolean }>
  fetchedAt: string
  expiresAt: string
  expiresAtMs: number
  ttlSeconds: number
}

export interface LiveTelemetryReader {
  snapshot(input?: Record<string, unknown>): Promise<Record<string, unknown> | null> | Record<string, unknown> | null
}

export interface RuntimeProviderTemplateSeed {
  code: string
  name: string
  icon?: string
  category?: 'vendor' | 'cloud' | 'relay' | 'local'
  description?: string
  baseUrl: string
  protocol: string
  providerType?: string
  capabilities?: string[]
  models?: string[]
  vendorKey?: string
  endpoints?: Record<string, unknown>
  links?: Record<string, unknown>
  i18n?: Record<string, { name?: string; description?: string }>
  source?: string
  adapterId?: string
  pluginId?: string
}

export interface RuntimePluginRegistry {
  list(): unknown[]
  setupSchemas(): unknown[]
  providerTemplates(): RuntimeProviderTemplateSeed[]
  providerAdapters?(): unknown[]
  providerAdapterDiagnostics?(providers: Array<{
    code: string
    name?: string | null
    protocol: string
    adapterId?: string | null
    sourceTemplate?: string | null
  }>): Record<string, unknown>
  tools(): Array<Record<string, unknown>>
  promptSkills?(): Array<Record<string, unknown>>
  renderPromptSkill?(name: string, input: Record<string, unknown>): Promise<Record<string, unknown>>
  invokeTool(name: string, args: Record<string, unknown>): Promise<unknown>
  setup(pluginId: string, input: Record<string, unknown>): Promise<unknown>
  authorize(pluginId: string, input: Record<string, unknown>): Promise<unknown>
  startOAuth?(pluginId: string, input: Record<string, unknown>): Promise<Record<string, unknown>>
  completeOAuth?(pluginId: string, input: Record<string, unknown>): Promise<unknown>
  pollDeviceCode?(pluginId: string, input: Record<string, unknown>): Promise<Record<string, unknown>>
  refreshAuth?(pluginId: string, input: Record<string, unknown>): Promise<unknown>
  revokeAuth?(pluginId: string, input: Record<string, unknown>): Promise<unknown>
  rotateApiKey?(pluginId: string, input: Record<string, unknown>): Promise<unknown>
  setStatus(pluginId: string, status: 'ENABLED' | 'DISABLED', actorId?: string): Promise<unknown>
  diagnostics(pluginId?: string): Promise<Record<string, unknown>>
  lockDiagnostics?(): Record<string, unknown>
  installPlugin?(source: unknown): Promise<unknown>
  upgradePlugin?(pluginId: string, source: unknown): Promise<unknown>
  uninstallPlugin?(pluginId: string): Promise<unknown>
  reloadPlugins?(): Promise<unknown>
}

export interface ConsoleRuntimeOptions {
  db: DatabaseService
  settings: SettingsService
  audit: AuditService
  credentialCipher?: CredentialCipher
  appKeyHasher?: AppKeySecretHasher
  serviceLookup?: (key: string) => unknown
  detailLogDir?: string
  /** Optional shared short-TTL read cache (tests inject a clocked instance). */
  cache?: ShortTtlCache
}

export interface ConsoleServices {
  providerQuery: ProviderQueryService
  providerLifecycle: ProviderLifecycleService
  providerModel: ProviderModelService
  providerCredential: ProviderCredentialService
  pricing: PricingService
  route: RouteService
  client: ClientService
  clientAppKey: ClientAppKeyService
  clientOnboarding: ClientOnboardingService
  clientTemplate: ClientTemplateService
  modelCatalog: ModelCatalogService
  requestLog: RequestLogService
  metricAggregate: MetricAggregateService
  rollup: RollupService
  cache?: ShortTtlCache
}

function deriveMaterial(reference: string, purpose: string): Buffer {
  const master = process.env[reference]
  if (!master || master.trim() === '') {
    throw new Error(`Missing ${reference} required to derive Nexmux credential keys`)
  }
  return createHash('sha256').update(`${master}:${purpose}`).digest()
}

/** Build the AES key and AppKey pepper from explicit env vars or the framework master key. */
export function resolveCredentialCipher(): CredentialCipher {
  const explicit = process.env.NEXMUX_CREDENTIAL_KEY
  if (explicit !== undefined && explicit.trim() !== '') return CredentialCipher.fromEncoded(explicit)
  return new CredentialCipher(deriveMaterial('COMLINO_MASTER_KEY', 'nexmux-credential-v1'))
}

export function resolveAppKeyHasher(): AppKeySecretHasher {
  const explicit = process.env.NEXMUX_APP_KEY_PEPPER
  if (explicit !== undefined && explicit.trim().length >= 16) return new AppKeySecretHasher(explicit)
  return new AppKeySecretHasher(deriveMaterial('COMLINO_MASTER_KEY', 'nexmux-app-key-pepper-v1').toString('hex'))
}

/** Shared runtime collaborators for nm-console endpoints and the in-process snapshot source. */
export class ConsoleRuntime {
  readonly db: DatabaseService
  readonly settings: SettingsService
  readonly audit: AuditService
  readonly cipher: CredentialCipher
  readonly appKeyHasher: AppKeySecretHasher
  readonly snapshotCache: ConfigSnapshotCache
  readonly readCache: ShortTtlCache
  readonly detailStore: DetailLogStore
  readonly detailReader: (ref: Record<string, unknown> | null | undefined) => Promise<Record<string, unknown> | null>
  /** In-memory upstream model catalog cache (TTL 5 minutes), cleared manually. */
  readonly providerCatalogCache = new Map<string, ProviderCatalogCacheEntry>()
  private readonly serviceLookup?: (key: string) => unknown

  constructor(options: ConsoleRuntimeOptions) {
    this.db = options.db
    this.settings = options.settings
    this.audit = options.audit
    this.cipher = options.credentialCipher ?? resolveCredentialCipher()
    this.appKeyHasher = options.appKeyHasher ?? resolveAppKeyHasher()
    this.serviceLookup = options.serviceLookup
    const detailDir =
      options.detailLogDir ?? process.env.NEXMUX_DETAIL_LOG_DIR ?? resolve(process.cwd(), 'data', 'detail-logs')
    this.detailStore = new DetailLogStore(detailDir)
    this.detailReader = (ref) => this.detailStore.read(ref)
    const builder = new ConfigSnapshotBuilder(this.db, {
      serviceSettings: () => this.serviceSettingsMap()
    })
    this.snapshotCache = new ConfigSnapshotCache(builder)
    this.readCache = options.cache ?? new ShortTtlCache()
  }

  forActor(actorId: string): ConsoleServices {
    return {
      providerQuery: new ProviderQueryService(this.db, actorId),
      providerLifecycle: new ProviderLifecycleService(this.db, actorId),
      providerModel: new ProviderModelService(this.db, actorId),
      providerCredential: new ProviderCredentialService(this.db, this.cipher, actorId),
      pricing: new PricingService(this.db, actorId),
      route: new RouteService(this.db, actorId),
      client: new ClientService(this.db, actorId),
      clientAppKey: new ClientAppKeyService(this.db, this.appKeyHasher, actorId),
      clientOnboarding: new ClientOnboardingService(this.db, this.appKeyHasher, actorId),
      clientTemplate: new ClientTemplateService(this.db, actorId),
      modelCatalog: new ModelCatalogService(this.db, actorId),
      requestLog: new RequestLogService(this.db),
      metricAggregate: new MetricAggregateService(this.db),
      rollup: new RollupService(this.db),
      cache: this.readCache
    }
  }

  /** Optional in-process Runtime live telemetry (MEMORY_FIRST path). */
  liveReader(): LiveTelemetryReader | undefined {
    const service = this.serviceLookup?.('nexmux.runtime.live') as LiveTelemetryReader | undefined
    return service && typeof service.snapshot === 'function' ? service : undefined
  }

  /** Optional in-process plugin registry (provided by nm-runtime plugin). */
  pluginRegistry(): RuntimePluginRegistry | undefined {
    const service = this.serviceLookup?.('nexmux.runtime.plugins') as RuntimePluginRegistry | undefined
    return service && typeof service.providerTemplates === 'function' && typeof service.tools === 'function'
      ? service
      : undefined
  }

  /** Optional in-process Runtime debug channel (provided by nm-runtime plugin). */
  debugChannel(): RuntimeDebugChannel | undefined {
    const service = this.serviceLookup?.('nexmux.runtime.debug') as RuntimeDebugChannel | undefined
    return service && typeof service.invoke === 'function' ? service : undefined
  }

  /** Mark runtime config stale after any successful config write. */
  invalidateSnapshot(): void {
    this.snapshotCache.invalidate()
    // Notify an in-process runtime gateway (if mounted) so its snapshot refreshes
    // before the next hot-path request. Cross-process gateways poll the internal
    // snapshot endpoint instead.
    const runtimeGateway = this.serviceLookup?.('nexmux.runtime.gateway') as
      | { refreshSnapshot?: () => Promise<unknown> | unknown }
      | undefined
    if (runtimeGateway !== undefined && typeof runtimeGateway.refreshSnapshot === 'function') {
      try {
        Promise.resolve(runtimeGateway.refreshSnapshot()).catch(() => undefined)
      } catch {
        // refresh failures keep the last good runtime snapshot
      }
    }
  }

  /** Flat map of `nexmux.service.*` settings for snapshots. */
  async serviceSettingsMap(): Promise<Record<string, unknown>> {
    const entries = await this.settings.list()
    const result: Record<string, unknown> = {}
    for (const entry of entries) {
      if (entry.key.startsWith('nexmux.service.')) {
        result[entry.key.slice('nexmux.service.'.length)] = entry.value
      }
    }
    return result
  }
}
