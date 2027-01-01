import type { FilterQuery } from '@mikro-orm/core'
import { type DataRepository, type DatabaseService } from '@comlino/core/database'
import { LimitCounterEntity } from '../domain/entity/limit-counter.entity.js'

export class LimitCounterRepository {
  private readonly repo: DataRepository<LimitCounterEntity>

  constructor(db: DatabaseService) {
    this.repo = db.globalRepository(LimitCounterEntity, {
      idField: 'counterId',
      creatableFields: ['counterKey', 'used', 'windowStart', 'expiresAt'],
      updatableFields: ['used', 'windowStart', 'expiresAt'],
      allowedSorts: ['expiresAt', 'createdAt']
    })
  }

  findByKey(counterKey: string): Promise<LimitCounterEntity | null> {
    return this.repo.findOne({ counterKey })
  }

  findExpired(at: Date): Promise<LimitCounterEntity[]> {
    return this.repo.find({ expiresAt: { $lte: at } } as unknown as FilterQuery<LimitCounterEntity>)
  }

  create(data: Record<string, unknown>): Promise<LimitCounterEntity> {
    return this.repo.create(data)
  }

  update(counterId: string, data: Record<string, unknown>): Promise<LimitCounterEntity> {
    return this.repo.update(counterId, data)
  }

  delete(counterId: string): Promise<boolean> {
    return this.repo.delete(counterId)
  }
}
