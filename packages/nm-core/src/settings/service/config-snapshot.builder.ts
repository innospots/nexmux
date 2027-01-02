import { createHash } from 'node:crypto'
import type { DatabaseService } from '@comlino/core/database'
import { ClientAppKeyRepository, ClientRepository } from '../../access/repository/client.repository.js'
import { PriceBookRepository } from '../../pricing/repository/price-book.repository.js'
import {
  ProviderCredentialRepository,
  ProviderModelRepository,
  ProviderRepository
} from '../../provider/repository/provider.repository.js'
import { RouteRepository } from '../../route/repository/route.repository.js'

export interface ConfigSnapshotOptions {
  /** Resolve framework Settings values included in the deterministic snapshot. */
  serviceSettings?: () => Promise<Record<string, unknown>> | Record<string, unknown>
}

export interface ConfigSnapshot {
  snapshotHash: string
  generatedAt: string
  providers: Record<string, unknown>
  credentials: Record<string, unknown>
  providerModels: Record<string, unknown>
  routes: Record<string, unknown>
  modelAliases: Record<string, string>
  clients: Record<string, unknown>
  appKeys: Record<string, unknown>
  priceBooks: Record<string, unknown>
  serviceSettings: Record<string, unknown>
}

/** Deterministic content-hash config snapshot builder (no plaintext secrets). */
export class ConfigSnapshotBuilder {
  private readonly providers: ProviderRepository
  private readonly credentials: ProviderCredentialRepository
  private readonly models: ProviderModelRepository
  private readonly routes: RouteRepository
  private readonly clients: ClientRepository
  private readonly appKeys: ClientAppKeyRepository
  private readonly prices: PriceBookRepository
  private readonly options: ConfigSnapshotOptions

  constructor(db: DatabaseService, options: ConfigSnapshotOptions = {}) {
    this.options = options
    this.providers = new ProviderRepository(db)
    this.credentials = new ProviderCredentialRepository(db)
    this.models = new ProviderModelRepository(db)
    this.routes = new RouteRepository(db)
    this.clients = new ClientRepository(db)
    this.appKeys = new ClientAppKeyRepository(db)
    this.prices = new PriceBookRepository(db)
  }

  async build(): Promise<ConfigSnapshot> {
    const [providers, models, routes, clients, prices] = await Promise.all([
      this.providers.findAll(),
      this.models.findAll(),
      this.routes.findAll(),
      this.clients.findAll(),
      this.prices.findAll()
    ])
    const credentials = await collectCredentials(this.credentials, providers.map((item) => item.providerId))
    const appKeys = await collectAppKeys(this.appKeys, clients.map((item) => item.clientId))
    const snapshot: Omit<ConfigSnapshot, 'snapshotHash' | 'generatedAt'> = {
      providers: keyBy(providers, (row) => row.providerId, (row) => ({
        providerId: row.providerId,
        code: row.code,
        name: row.name,
        protocol: row.protocol,
        baseUrl: row.baseUrl,
        status: row.status,
        healthStatus: row.healthStatus,
        available: row.available,
        advanced: row.advancedJson ?? null
      })),
      credentials: keyBy(credentials, (row) => row.credentialId, (row) => ({
        credentialId: row.credentialId,
        providerId: row.providerId,
        status: row.status,
        hint: row.secretHint ?? null,
        secretEnvelope: row.secretCipher,
        weight: row.weight,
        priority: row.priority ?? null,
        keyVersion: row.keyVersion
      })),
      providerModels: keyBy(models, (row) => row.providerModelId, (row) => ({
        providerModelId: row.providerModelId,
        providerId: row.providerId,
        upstreamModelId: row.upstreamModelId,
        modelFamily: row.modelFamily,
        enabled: row.enabled,
        config: row.configJson ?? null,
        costPriceBookCode: row.costPriceBookCode ?? null,
        costRate: row.costRate ?? null
      })),
      routes: keyBy(routes, (row) => row.routeId, (row) => ({
        routeId: row.routeId,
        code: row.code,
        alias: row.alias,
        status: row.status,
        strategy: row.strategy ?? null,
        path: row.path ?? null,
        protocol: row.protocol ?? null,
        operation: row.operation ?? null,
        config: row.configJson ?? null,
        currentRouteVersionId: row.currentRouteVersionId ?? null
      })),
      modelAliases: Object.fromEntries(
        routes.filter((row) => row.status !== 'DRAFT').map((row) => [row.alias, row.routeId])
      ),
      clients: keyBy(clients, (row) => row.clientId, (row) => ({
        clientId: row.clientId,
        code: row.code,
        name: row.name,
        status: row.status,
        expiresAt: row.expiresAt ? new Date(row.expiresAt).toISOString() : null,
        externalProtocols: row.externalProtocolsJson ?? null,
        externalPath: row.externalPath ?? null,
        allowModelList: row.allowModelList,
        config: row.configJson ?? null
      })),
      appKeys: keyBy(appKeys, (row) => row.appKeyId, (row) => ({
        appKeyId: row.appKeyId,
        clientId: row.clientId,
        status: row.status,
        secretHash: row.secretHash,
        secretVersion: row.secretVersion,
        expiresAt: row.expiresAt ? new Date(row.expiresAt).toISOString() : null
      })),
      priceBooks: keyBy(
        prices.filter((row) => row.status === 'ACTIVE'),
        (row) => row.priceBookId,
        (row) => ({
          priceBookId: row.priceBookId,
          code: row.code,
          priceDomain: row.priceDomain,
          purpose: row.purpose,
          version: row.versionNo,
          pricingUnit: row.pricingUnit === 'CREDIT' ? 'CREDIT' : 'CURRENCY',
          currency: row.currency,
          effectiveAt: row.effectiveAt ? new Date(row.effectiveAt).toISOString() : null,
          tiers: row.tiersJson,
          timeRules: row.timeRulesJson ?? []
        })
      ),
      serviceSettings: this.options.serviceSettings ? await this.options.serviceSettings() : {}
    }
    const canonical = canonicalJson(snapshot)
    const snapshotHash = createHash('sha256').update(canonical).digest('hex')
    return {
      ...snapshot,
      snapshotHash,
      generatedAt: new Date().toISOString()
    }
  }
}

/** Stable JSON with sorted object keys; arrays keep order. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`
}

function keyBy<T>(rows: T[], pickKey: (row: T) => string, map: (row: T) => unknown): Record<string, unknown> {
  return Object.fromEntries(rows.map((row) => [pickKey(row), map(row)]))
}

async function collectCredentials(repo: ProviderCredentialRepository, providerIds: string[]) {
  const rows = await Promise.all(providerIds.map((providerId) => repo.findByProvider(providerId)))
  return rows.flat()
}

async function collectAppKeys(repo: ClientAppKeyRepository, clientIds: string[]) {
  const rows = await Promise.all(clientIds.map((clientId) => repo.findByClient(clientId)))
  return rows.flat()
}
