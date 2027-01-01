import type { DatabaseService } from '@comlino/core/database'
import type { CredentialCipher } from '../../shared/security/credential-cipher.js'
import {
  toPluginInstanceModel,
  type PluginInstanceModel
} from '../domain/model/plugin-instance.model.js'
import { PluginInstanceRepository } from '../repository/plugin-instance.repository.js'

export interface EnsurePluginInstanceInput {
  pluginId: string
  pluginVersion?: string | null
  artifactDigest?: string | null
  displayName?: string | null
  instanceKey?: string
}

export interface PluginSetupInput {
  config?: Record<string, unknown>
  secrets?: Record<string, string>
  actorId?: string
  instanceKey?: string
}

export interface PluginAuthorizeInput {
  auth: Record<string, unknown>
  secrets?: Record<string, string>
  actorId?: string
  instanceKey?: string
}

/** Plugin instance persistence: public config, encrypted secrets, auth state and diagnostics. */
export class PluginInstanceService {
  private readonly repo: PluginInstanceRepository

  constructor(
    private readonly db: DatabaseService,
    private readonly cipher?: CredentialCipher
  ) {
    this.repo = new PluginInstanceRepository(db)
  }

  private repoFor(actorId?: string): PluginInstanceRepository {
    return actorId !== undefined && actorId !== '' ? new PluginInstanceRepository(this.db, actorId) : this.repo
  }

  async list(): Promise<PluginInstanceModel[]> {
    return (await this.repo.findAll()).map(toPluginInstanceModel)
  }

  async get(pluginId: string, instanceKey = 'default'): Promise<PluginInstanceModel | null> {
    const entity = await this.repo.findByPlugin(pluginId, instanceKey)
    return entity === null ? null : toPluginInstanceModel(entity)
  }

  async ensureInstalled(input: EnsurePluginInstanceInput): Promise<PluginInstanceModel> {
    const instanceKey = input.instanceKey ?? 'default'
    const existing = await this.repo.findByPlugin(input.pluginId, instanceKey)
    if (existing !== null) {
      const changed =
        (input.pluginVersion !== undefined && input.pluginVersion !== null && existing.pluginVersion !== input.pluginVersion) ||
        (input.artifactDigest !== undefined && input.artifactDigest !== null && existing.artifactDigest !== input.artifactDigest) ||
        (input.displayName !== undefined && input.displayName !== null && existing.displayName !== input.displayName)
      if (!changed) return toPluginInstanceModel(existing)
      const updated = await this.repo.update(existing.pluginInstanceId, {
        ...(input.pluginVersion !== undefined ? { pluginVersion: input.pluginVersion } : {}),
        ...(input.artifactDigest !== undefined ? { artifactDigest: input.artifactDigest } : {}),
        ...(input.displayName !== undefined ? { displayName: input.displayName } : {})
      })
      return toPluginInstanceModel(updated)
    }
    const created = await this.repo.create({
      pluginId: input.pluginId,
      pluginVersion: input.pluginVersion ?? null,
      artifactDigest: input.artifactDigest ?? null,
      instanceKey,
      displayName: input.displayName ?? null,
      status: 'INSTALLED',
      installedAt: new Date()
    })
    return toPluginInstanceModel(created)
  }

  async setup(pluginId: string, input: PluginSetupInput): Promise<PluginInstanceModel> {
    const instanceKey = input.instanceKey ?? 'default'
    const repo = this.repoFor(input.actorId)
    const entity = await this.requireEntity(pluginId, instanceKey, repo)
    const encrypted = this.encryptSecrets(input.secrets)
    const now = new Date()
    const updated = await repo.update(entity.pluginInstanceId, {
      configJson: input.config !== undefined ? { ...(entity.configJson ?? {}), ...input.config } : (entity.configJson ?? {}),
      ...(encrypted !== undefined ? { secretCipherJson: { ...(entity.secretCipherJson ?? {}), ...encrypted } } : {}),
      status: entity.authJson !== null && entity.authJson !== undefined ? 'AUTHORIZED' : 'CONFIGURED',
      lastError: null,
      configuredAt: now
    })
    return toPluginInstanceModel(updated)
  }

  async authorize(pluginId: string, input: PluginAuthorizeInput): Promise<PluginInstanceModel> {
    const instanceKey = input.instanceKey ?? 'default'
    const repo = this.repoFor(input.actorId)
    const entity = await this.requireEntity(pluginId, instanceKey, repo)
    const encrypted = this.encryptSecrets(input.secrets)
    const now = new Date()
    const updated = await repo.update(entity.pluginInstanceId, {
      authJson: input.auth,
      ...(encrypted !== undefined ? { secretCipherJson: { ...(entity.secretCipherJson ?? {}), ...encrypted } } : {}),
      status: 'AUTHORIZED',
      lastError: null,
      authorizedAt: now
    })
    return toPluginInstanceModel(updated)
  }

  async setStatus(
    pluginId: string,
    status: string,
    options: { error?: string | null; actorId?: string; instanceKey?: string } = {}
  ): Promise<PluginInstanceModel> {
    const repo = this.repoFor(options.actorId)
    const entity = await this.requireEntity(pluginId, options.instanceKey ?? 'default', repo)
    const updated = await repo.update(entity.pluginInstanceId, {
      status,
      ...(options.error !== undefined ? { lastError: options.error } : {})
    })
    return toPluginInstanceModel(updated)
  }

  async recordError(pluginId: string, message: string, instanceKey = 'default'): Promise<PluginInstanceModel> {
    return this.setStatus(pluginId, 'ERROR', { error: message, instanceKey })
  }

  /** Runtime-only secret resolution; plaintext values must never be returned by APIs or logged. */
  async resolveSecrets(pluginId: string, instanceKey = 'default'): Promise<Record<string, string>> {
    const entity = await this.repo.findByPlugin(pluginId, instanceKey)
    if (entity === null || entity.secretCipherJson === null || entity.secretCipherJson === undefined) return {}
    const secrets: Record<string, string> = {}
    for (const [key, value] of Object.entries(entity.secretCipherJson)) {
      if (typeof value !== 'string' || value === '') continue
      if (this.cipher === undefined) throw new Error('Plugin secrets require a credential cipher')
      secrets[key] = this.cipher.decrypt(value)
    }
    return secrets
  }


  /** Remove expired OAuth pendingAuth state from plugin instances; returns cleared count. */
  async cleanupExpiredPendingAuth(now: Date = new Date()): Promise<number> {
    const rows = await this.repo.findAll()
    let cleared = 0
    for (const entity of rows) {
      const auth = entity.authJson
      if (auth === null || auth === undefined) continue
      const pending = auth.pendingAuth
      if (pending === null || pending === undefined || typeof pending !== 'object') continue
      const expiresAtRaw = (pending as Record<string, unknown>).expiresAt ?? (pending as Record<string, unknown>).expires_at
      const expiresAt = typeof expiresAtRaw === 'string' || expiresAtRaw instanceof Date ? new Date(expiresAtRaw) : null
      if (expiresAt === null || Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() > now.getTime()) continue
      const rest = { ...auth }
      delete rest.pendingAuth
      await this.repo.update(entity.pluginInstanceId, { authJson: rest })
      cleared += 1
    }
    return cleared
  }

  async delete(pluginId: string, instanceKey = 'default'): Promise<boolean> {
    const entity = await this.repo.findByPlugin(pluginId, instanceKey)
    if (entity === null) return false
    return this.repo.delete(entity.pluginInstanceId)
  }

  /** Remove all instances (config/secrets/auth) for an uninstalled plugin. */
  async deleteByPlugin(pluginId: string): Promise<number> {
    const rows = (await this.repo.findAll()).filter((row) => row.pluginId === pluginId)
    let removed = 0
    for (const row of rows) {
      if (await this.repo.delete(row.pluginInstanceId)) removed += 1
    }
    return removed
  }

  private encryptSecrets(secrets: Record<string, string> | undefined): Record<string, string> | undefined {
    if (secrets === undefined) return undefined
    const entries = Object.entries(secrets)
    if (entries.length === 0) return {}
    if (this.cipher === undefined) throw new Error('Plugin secrets require a credential cipher')
    const result: Record<string, string> = {}
    for (const [key, value] of entries) {
      result[key] = this.cipher.encrypt(value).cipher
    }
    return result
  }

  private async requireEntity(pluginId: string, instanceKey: string, repo: PluginInstanceRepository = this.repo) {
    const existing = await repo.findByPlugin(pluginId, instanceKey)
    if (existing !== null) return existing
    const created = await repo.create({
      pluginId,
      instanceKey,
      status: 'INSTALLED',
      installedAt: new Date()
    })
    return created
  }
}
