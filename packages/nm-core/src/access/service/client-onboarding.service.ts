import type { DatabaseService } from '@comlino/core/database'
import { AppKeySecretHasher } from '../../shared/security/app-key-secret.js'
import type { ClientAppKeyModel, ClientModel } from '../domain/model/client.model.js'
import { ClientAppKeyService } from './client-app-key.service.js'
import { ClientService, type CreateClientInput } from './client.service.js'

export interface OnboardClientResult {
  client: ClientModel
  appKey: ClientAppKeyModel
  appKeyPlaintext: string
}

/** Creates a client and its initial AppKey, returning the secret exactly once. */
export class ClientOnboardingService {
  private readonly clients: ClientService
  private readonly appKeys: ClientAppKeyService

  constructor(db: DatabaseService, hasher: AppKeySecretHasher, actorId = 'system') {
    this.clients = new ClientService(db, actorId)
    this.appKeys = new ClientAppKeyService(db, hasher, actorId)
  }

  async onboard(input: CreateClientInput): Promise<OnboardClientResult> {
    const client = await this.clients.create(input)
    const issued = await this.appKeys.create(client.code, {
      name: 'default',
      expiresAt: input.expiresAt ?? null
    })
    return { client, appKey: issued.appKey, appKeyPlaintext: issued.plaintext }
  }
}
