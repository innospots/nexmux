import { BusinessError, NotFoundError, ValidationError } from '@comlino/base'
import type { DatabaseService } from '@comlino/core/database'
import { CredentialCipher } from '../../shared/security/credential-cipher.js'
import { ProviderCodes } from '../../shared/domain/status/nexmux.status.js'
import {
  toProviderCredentialView,
  type ProviderCredentialView
} from '../domain/model/provider.model.js'
import {
  ProviderCredentialRepository,
  ProviderRepository
} from '../repository/provider.repository.js'

export interface AddCredentialInput {
  name?: string | null
  secret: string
  weight?: number
  priority?: number | null
  expiresAt?: Date | null
  extra?: Record<string, unknown> | null
}

/** Provider credential lifecycle; plaintext only exists transiently in memory. */
export class ProviderCredentialService {
  private readonly providers: ProviderRepository
  private readonly credentials: ProviderCredentialRepository
  private readonly cipher: CredentialCipher

  constructor(db: DatabaseService, cipher: CredentialCipher, actorId = 'system') {
    this.providers = new ProviderRepository(db, actorId)
    this.credentials = new ProviderCredentialRepository(db)
    this.cipher = cipher
  }

  async add(providerCode: string, input: AddCredentialInput): Promise<ProviderCredentialView> {
    const provider = await this.requireProvider(providerCode)
    if (typeof input.secret !== 'string' || input.secret.trim().length === 0) {
      throw new ValidationError([{ field: 'secret', code: 'REQUIRED', message: 'secret is required' }])
    }
    const encrypted = this.cipher.encrypt(input.secret)
    const entity = await this.credentials.create({
      providerId: provider.providerId,
      name: input.name ?? 'default',
      secretCipher: encrypted.cipher,
      secretHint: encrypted.hint,
      keyVersion: 1,
      weight: input.weight ?? 100,
      priority: input.priority ?? null,
      status: 'ENABLED',
      expiresAt: input.expiresAt ?? null,
      extraJson: input.extra ?? null
    })
    await this.refreshProviderKeyState(provider.providerId)
    return toProviderCredentialView(entity)
  }

  async list(providerCode: string): Promise<ProviderCredentialView[]> {
    const provider = await this.requireProvider(providerCode)
    const rows = await this.credentials.findByProvider(provider.providerId)
    return rows.map(toProviderCredentialView)
  }

  async setStatus(credentialId: string, status: 'ENABLED' | 'DISABLED' | 'INVALID'): Promise<ProviderCredentialView> {
    const entity = await this.credentials.findById(credentialId).catch(() => {
      throw new NotFoundError(ProviderCodes.CREDENTIAL_NOT_FOUND, { credentialId })
    })
    const updated = await this.credentials.update(credentialId, { status })
    await this.refreshProviderKeyState(entity.providerId)
    return toProviderCredentialView(updated)
  }

  async remove(credentialId: string): Promise<void> {
    const entity = await this.credentials.findById(credentialId).catch(() => {
      throw new NotFoundError(ProviderCodes.CREDENTIAL_NOT_FOUND, { credentialId })
    })
    await this.credentials.delete(credentialId)
    await this.refreshProviderKeyState(entity.providerId)
  }

  /** Runtime-only resolution; callers must never log or return plaintext. */
  async resolveSecret(credentialId: string): Promise<string> {
    const entity = await this.credentials.findById(credentialId).catch(() => {
      throw new NotFoundError(ProviderCodes.CREDENTIAL_NOT_FOUND, { credentialId })
    })
    if (entity.status !== 'ENABLED') {
      throw new BusinessError(ProviderCodes.CREDENTIAL_NOT_FOUND, { credentialId, status: entity.status })
    }
    return this.cipher.decrypt(entity.secretCipher)
  }

  private async refreshProviderKeyState(providerId: string): Promise<void> {
    const provider = await this.providers.findById(providerId)
    const rows = await this.credentials.findByProvider(providerId)
    const hasEnabled = rows.some((row) => row.status === 'ENABLED')
    const keyStatus = hasEnabled ? 'configured' : 'pending'
    const available = provider.status === 'ENABLED' && hasEnabled
    await this.providers.update(providerId, { keyStatus, available })
  }

  private async requireProvider(code: string) {
    const provider = await this.providers.findByCode(code)
    if (!provider) throw new NotFoundError(ProviderCodes.NOT_FOUND, { code })
    return provider
  }
}
