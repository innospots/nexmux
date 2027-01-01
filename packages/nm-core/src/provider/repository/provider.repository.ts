import { type DataRepository, type DatabaseService } from '@comlino/core/database'
import { ProviderEntity } from '../domain/entity/provider.entity.js'
import { ProviderCredentialEntity } from '../domain/entity/provider-credential.entity.js'
import { ProviderModelEntity } from '../domain/entity/provider-model.entity.js'

const PROVIDER_CREATABLE = [
  'code',
  'name',
  'icon',
  'category',
  'description',
  'protocol',
  'baseUrl',
  'status',
  'keyStatus',
  'available',
  'healthStatus',
  'healthCheckedAt',
  'modelsSyncedAt',
  'sourceTemplate',
  'advancedJson'
] as const

const PROVIDER_UPDATABLE = PROVIDER_CREATABLE.filter((field) => field !== 'code')

/** Persistence gateway for provider master records (global table). */
export class ProviderRepository {
  private readonly repo: DataRepository<ProviderEntity>

  constructor(db: DatabaseService, actorId = 'system') {
    this.repo = db.globalRepository(ProviderEntity, {
      idField: 'providerId',
      actorId,
      creatableFields: [...PROVIDER_CREATABLE],
      updatableFields: [...PROVIDER_UPDATABLE],
      allowedSorts: ['code', 'name', 'status', 'createdAt', 'updatedAt']
    })
  }

  findById(providerId: string): Promise<ProviderEntity> {
    return this.repo.findById(providerId)
  }

  findByCode(code: string): Promise<ProviderEntity | null> {
    return this.repo.findOne({ code })
  }

  findAll(): Promise<ProviderEntity[]> {
    return this.repo.find({}, { orderBy: { code: 'asc' } })
  }

  count(): Promise<number> {
    return this.repo.count({})
  }

  create(data: Record<string, unknown>): Promise<ProviderEntity> {
    return this.repo.create(data)
  }

  update(providerId: string, data: Record<string, unknown>): Promise<ProviderEntity> {
    return this.repo.update(providerId, data)
  }

  delete(providerId: string): Promise<boolean> {
    return this.repo.delete(providerId)
  }
}

/** Persistence gateway for provider credentials. */
export class ProviderCredentialRepository {
  private readonly repo: DataRepository<ProviderCredentialEntity>

  constructor(db: DatabaseService) {
    this.repo = db.globalRepository(ProviderCredentialEntity, {
      idField: 'credentialId',
      creatableFields: [
        'providerId',
        'name',
        'secretCipher',
        'secretHint',
        'keyVersion',
        'weight',
        'priority',
        'status',
        'expiresAt',
        'lastUsedAt',
        'lastVerifiedAt',
        'extraJson'
      ],
      updatableFields: [
        'name',
        'secretCipher',
        'secretHint',
        'keyVersion',
        'weight',
        'priority',
        'status',
        'expiresAt',
        'lastUsedAt',
        'lastVerifiedAt',
        'extraJson'
      ],
      allowedSorts: ['weight', 'priority', 'createdAt']
    })
  }

  findById(credentialId: string): Promise<ProviderCredentialEntity> {
    return this.repo.findById(credentialId)
  }

  findByProvider(providerId: string): Promise<ProviderCredentialEntity[]> {
    return this.repo.find({ providerId }, { orderBy: { priority: 'asc', weight: 'desc' } })
  }

  countByProvider(providerId: string): Promise<number> {
    return this.repo.count({ providerId })
  }

  create(data: Record<string, unknown>): Promise<ProviderCredentialEntity> {
    return this.repo.create(data)
  }

  update(credentialId: string, data: Record<string, unknown>): Promise<ProviderCredentialEntity> {
    return this.repo.update(credentialId, data)
  }

  delete(credentialId: string): Promise<boolean> {
    return this.repo.delete(credentialId)
  }
}

/** Persistence gateway for provider model catalog entries. */
export class ProviderModelRepository {
  private readonly repo: DataRepository<ProviderModelEntity>

  constructor(db: DatabaseService) {
    this.repo = db.globalRepository(ProviderModelEntity, {
      idField: 'providerModelId',
      creatableFields: [
        'providerId',
        'upstreamModelId',
        'modelFamily',
        'displayName',
        'series',
        'contextWindow',
        'maxOutput',
        'enabled',
        'isCustom',
        'syncedAt',
        'configJson',
        'costPriceBookCode',
        'costRate'
      ],
      updatableFields: [
        'modelFamily',
        'displayName',
        'series',
        'contextWindow',
        'maxOutput',
        'enabled',
        'configJson',
        'costPriceBookCode',
        'costRate'
      ],
      allowedSorts: ['providerId', 'modelFamily', 'upstreamModelId', 'createdAt']
    })
  }

  findById(providerModelId: string): Promise<ProviderModelEntity> {
    return this.repo.findById(providerModelId)
  }

  findByProvider(providerId: string): Promise<ProviderModelEntity[]> {
    return this.repo.find({ providerId }, { orderBy: { modelFamily: 'asc', upstreamModelId: 'asc' } })
  }

  findByProviderAndUpstream(providerId: string, upstreamModelId: string): Promise<ProviderModelEntity | null> {
    return this.repo.findOne({ providerId, upstreamModelId })
  }

  findAll(): Promise<ProviderModelEntity[]> {
    return this.repo.find({}, { orderBy: { modelFamily: 'asc', providerId: 'asc' } })
  }

  countByProvider(providerId: string): Promise<number> {
    return this.repo.count({ providerId })
  }

  create(data: Record<string, unknown>): Promise<ProviderModelEntity> {
    return this.repo.create(data)
  }

  update(providerModelId: string, data: Record<string, unknown>): Promise<ProviderModelEntity> {
    return this.repo.update(providerModelId, data)
  }

  delete(providerModelId: string): Promise<boolean> {
    return this.repo.delete(providerModelId)
  }
}
