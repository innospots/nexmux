import type { FilterQuery } from '@mikro-orm/core'
import { type DataRepository, type DatabaseService } from '@comlino/core/database'
import { AlertRuleEntity } from '../domain/entity/alert-rule.entity.js'

const CREATABLE = [
  'name', 'metric', 'operator', 'threshold', 'windowSeconds', 'dimensionJson',
  'severity', 'enabled', 'notifyChannelsJson'
] as const

const UPDATABLE = CREATABLE as unknown as string[]

export class AlertRuleRepository {
  private readonly repo: DataRepository<AlertRuleEntity>

  constructor(db: DatabaseService, actorId = 'system') {
    this.repo = db.globalRepository(AlertRuleEntity, {
      idField: 'alertRuleId',
      actorId,
      creatableFields: [...CREATABLE],
      updatableFields: [...UPDATABLE],
      allowedSorts: ['name', 'severity', 'createdAt']
    })
  }

  findById(id: string): Promise<AlertRuleEntity> {
    return this.repo.findById(id)
  }

  findAll(): Promise<AlertRuleEntity[]> {
    return this.repo.find({} as FilterQuery<AlertRuleEntity>, { orderBy: { createdAt: 'asc' } })
  }

  findEnabled(): Promise<AlertRuleEntity[]> {
    return this.repo.find({ enabled: true } as FilterQuery<AlertRuleEntity>, { orderBy: { createdAt: 'asc' } })
  }

  create(data: Record<string, unknown>): Promise<AlertRuleEntity> {
    return this.repo.create(data)
  }

  update(id: string, data: Record<string, unknown>): Promise<AlertRuleEntity> {
    return this.repo.update(id, data)
  }

  delete(id: string): Promise<boolean> {
    return this.repo.delete(id)
  }
}
