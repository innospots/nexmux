import { BusinessError, NotFoundError } from '@comlino/base'
import type { DatabaseService } from '@comlino/core/database'
import { AppKeySecretHasher } from '../../shared/security/app-key-secret.js'
import { AccessCodes } from '../../shared/domain/status/nexmux.status.js'
import {
  toClientAppKeyModel,
  type ClientAppKeyModel,
  type ClientModel
} from '../domain/model/client.model.js'
import { toClientModel } from '../domain/model/client.model.js'
import { ClientAppKeyRepository, ClientRepository } from '../repository/client.repository.js'

export interface CreateAppKeyInput {
  name?: string | null
  expiresAt?: Date | null
}

export interface IssuedAppKey {
  appKey: ClientAppKeyModel
  plaintext: string
}

/** AppKey create/rotate/revoke/verify; secret plaintext is returned once. */
export class ClientAppKeyService {
  private readonly clients: ClientRepository
  private readonly keys: ClientAppKeyRepository
  private readonly hasher: AppKeySecretHasher

  constructor(db: DatabaseService, hasher: AppKeySecretHasher, actorId = 'system') {
    this.clients = new ClientRepository(db, actorId)
    this.keys = new ClientAppKeyRepository(db)
    this.hasher = hasher
  }

  async list(clientCode: string): Promise<ClientAppKeyModel[]> {
    const client = await this.requireClient(clientCode)
    return (await this.keys.findByClient(client.clientId)).map(toClientAppKeyModel)
  }

  async create(clientCode: string, input: CreateAppKeyInput = {}): Promise<IssuedAppKey> {
    const client = await this.requireClient(clientCode)
    const existing = await this.keys.findByClient(client.clientId)
    const generated = this.hasher.generate()
    const entity = await this.keys.create({
      clientId: client.clientId,
      name: input.name ?? 'default',
      secretHash: generated.secretHash,
      secretHint: generated.secretHint,
      secretVersion: 1,
      isDefault: existing.length === 0,
      status: 'ACTIVE',
      expiresAt: input.expiresAt ?? client.expiresAt ?? null
    })
    return { appKey: toClientAppKeyModel(entity), plaintext: generated.plaintext }
  }

  async rotate(clientCode: string, appKeyId: string): Promise<IssuedAppKey> {
    const client = await this.requireClient(clientCode)
    const key = await this.requireKey(client.clientId, appKeyId)
    if (key.status === 'REVOKED') {
      throw new BusinessError(AccessCodes.APP_KEY_REVOKED, { appKeyId })
    }
    const generated = this.hasher.generate()
    const updated = await this.keys.update(appKeyId, {
      secretHash: generated.secretHash,
      secretHint: generated.secretHint,
      secretVersion: key.secretVersion + 1,
      status: 'ACTIVE',
      rotatedAt: new Date()
    })
    return { appKey: toClientAppKeyModel(updated), plaintext: generated.plaintext }
  }

  async revoke(clientCode: string, appKeyId: string): Promise<ClientAppKeyModel> {
    const client = await this.requireClient(clientCode)
    const key = await this.requireKey(client.clientId, appKeyId)
    if (key.status === 'REVOKED') return toClientAppKeyModel(key)
    const updated = await this.keys.update(appKeyId, { status: 'REVOKED', revokedAt: new Date() })
    return toClientAppKeyModel(updated)
  }

  async verifySecret(secret: string): Promise<{ client: ClientModel; appKey: ClientAppKeyModel }> {
    const secretHash = this.hasher.hash(secret)
    const key = await this.keys.findBySecretHash(secretHash)
    if (!key || !this.hasher.verify(secret, key.secretHash)) {
      throw new BusinessError(AccessCodes.APP_KEY_NOT_FOUND)
    }
    if (key.status !== 'ACTIVE') throw new BusinessError(AccessCodes.APP_KEY_REVOKED, { appKeyId: key.appKeyId })
    const now = new Date()
    if (key.expiresAt && new Date(key.expiresAt) <= now) {
      throw new BusinessError(AccessCodes.APP_KEY_REVOKED, { appKeyId: key.appKeyId, reason: 'expired' })
    }
    const client = await this.clients.findById(key.clientId)
    if (client.status !== 'ENABLED' || (client.expiresAt && new Date(client.expiresAt) <= now)) {
      throw new BusinessError(AccessCodes.APP_KEY_REVOKED, { clientCode: client.code, reason: 'client unavailable' })
    }
    const updatedKey = await this.keys.update(key.appKeyId, { lastUsedAt: now })
    await this.clients.update(client.clientId, { lastUsedAt: now })
    return { client: toClientModel(client), appKey: toClientAppKeyModel(updatedKey) }
  }

  private async requireClient(code: string) {
    const client = await this.clients.findByCode(code)
    if (!client) throw new NotFoundError(AccessCodes.CLIENT_NOT_FOUND, { code })
    return client
  }

  private async requireKey(clientId: string, appKeyId: string) {
    const key = await this.keys.findById(appKeyId).catch(() => {
      throw new NotFoundError(AccessCodes.APP_KEY_NOT_FOUND, { appKeyId })
    })
    if (key.clientId !== clientId) throw new NotFoundError(AccessCodes.APP_KEY_NOT_FOUND, { appKeyId })
    return key
  }
}
