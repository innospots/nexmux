import { type DataRepository, type DatabaseService } from '@comlino/core/database'
import { ClientEntity } from '../domain/entity/client.entity.js'
import { ClientAppKeyEntity } from '../domain/entity/client-app-key.entity.js'
import { ClientTemplateEntity } from '../domain/entity/client-template.entity.js'

/** Persistence gateway for gateway/client aggregates and AppKeys. */
export class ClientRepository {
  private readonly repo: DataRepository<ClientEntity>

  constructor(db: DatabaseService, actorId = 'system') {
    this.repo = db.globalRepository(ClientEntity, {
      idField: 'clientId',
      actorId,
      creatableFields: [
        'code',
        'name',
        'customerName',
        'gatewayType',
        'gatewayTypeLabel',
        'description',
        'externalProtocolsJson',
        'externalPath',
        'allowModelList',
        'configJson',
        'status',
        'expiresAt',
        'clientTemplateId',
        'lastUsedAt'
      ],
      updatableFields: [
        'name',
        'customerName',
        'gatewayType',
        'gatewayTypeLabel',
        'description',
        'externalProtocolsJson',
        'externalPath',
        'allowModelList',
        'configJson',
        'status',
        'expiresAt',
        'clientTemplateId',
        'lastUsedAt'
      ],
      allowedSorts: ['code', 'name', 'status', 'createdAt']
    })
  }

  findById(clientId: string): Promise<ClientEntity> {
    return this.repo.findById(clientId)
  }

  findByCode(code: string): Promise<ClientEntity | null> {
    return this.repo.findOne({ code })
  }

  findAll(): Promise<ClientEntity[]> {
    return this.repo.find({}, { orderBy: { code: 'asc' } })
  }

  create(data: Record<string, unknown>): Promise<ClientEntity> {
    return this.repo.create(data)
  }

  update(clientId: string, data: Record<string, unknown>): Promise<ClientEntity> {
    return this.repo.update(clientId, data)
  }

  delete(clientId: string): Promise<boolean> {
    return this.repo.delete(clientId)
  }
}

export class ClientAppKeyRepository {
  private readonly repo: DataRepository<ClientAppKeyEntity>

  constructor(db: DatabaseService) {
    this.repo = db.globalRepository(ClientAppKeyEntity, {
      idField: 'appKeyId',
      creatableFields: [
        'clientId',
        'name',
        'secretHash',
        'secretHint',
        'secretVersion',
        'isDefault',
        'status',
        'expiresAt',
        'lastUsedAt',
        'lastUsedIp',
        'rotatedAt',
        'revokedAt'
      ],
      updatableFields: [
        'name',
        'secretHash',
        'secretHint',
        'secretVersion',
        'isDefault',
        'status',
        'expiresAt',
        'lastUsedAt',
        'lastUsedIp',
        'rotatedAt',
        'revokedAt'
      ],
      allowedSorts: ['createdAt', 'secretVersion']
    })
  }

  findById(appKeyId: string): Promise<ClientAppKeyEntity> {
    return this.repo.findById(appKeyId)
  }

  findByClient(clientId: string): Promise<ClientAppKeyEntity[]> {
    return this.repo.find({ clientId }, { orderBy: { createdAt: 'asc' } })
  }

  findBySecretHash(secretHash: string): Promise<ClientAppKeyEntity | null> {
    return this.repo.findOne({ secretHash })
  }

  create(data: Record<string, unknown>): Promise<ClientAppKeyEntity> {
    return this.repo.create(data)
  }

  update(appKeyId: string, data: Record<string, unknown>): Promise<ClientAppKeyEntity> {
    return this.repo.update(appKeyId, data)
  }

  delete(appKeyId: string): Promise<boolean> {
    return this.repo.delete(appKeyId)
  }
}

export class ClientTemplateRepository {
  private readonly repo: DataRepository<ClientTemplateEntity>

  constructor(db: DatabaseService, actorId = 'system') {
    this.repo = db.globalRepository(ClientTemplateEntity, {
      idField: 'clientTemplateId',
      actorId,
      creatableFields: ['code', 'name', 'description', 'snapshotJson'],
      updatableFields: ['name', 'description', 'snapshotJson'],
      allowedSorts: ['code', 'name', 'createdAt']
    })
  }

  findByCode(code: string): Promise<ClientTemplateEntity | null> {
    return this.repo.findOne({ code })
  }

  findAll(): Promise<ClientTemplateEntity[]> {
    return this.repo.find({}, { orderBy: { code: 'asc' } })
  }

  create(data: Record<string, unknown>): Promise<ClientTemplateEntity> {
    return this.repo.create(data)
  }

  update(clientTemplateId: string, data: Record<string, unknown>): Promise<ClientTemplateEntity> {
    return this.repo.update(clientTemplateId, data)
  }

  delete(clientTemplateId: string): Promise<boolean> {
    return this.repo.delete(clientTemplateId)
  }
}
