import type { FilterQuery } from '@mikro-orm/core'
import { type DataRepository, type DatabaseService } from '@comlino/core/database'
import { AlertEventEntity } from '../domain/entity/alert-event.entity.js'

const CREATABLE = [
  'alertRuleId', 'fingerprint', 'status', 'value', 'threshold', 'dimensionJson',
  'startedAt', 'resolvedAt', 'lastEvaluatedAt', 'summary', 'notifyStateJson'
] as const

const UPDATABLE = CREATABLE.filter((field) => field !== 'alertRuleId') as unknown as string[]

export class AlertEventRepository {
  private readonly repo: DataRepository<AlertEventEntity>

  constructor(db: DatabaseService) {
    this.repo = db.globalRepository(AlertEventEntity, {
      idField: 'alertEventId',
      creatableFields: [...CREATABLE],
      updatableFields: [...UPDATABLE],
      allowedSorts: ['startedAt', 'status']
    })
  }

  findById(id: string): Promise<AlertEventEntity> {
    return this.repo.findById(id)
  }

  findByFingerprint(fingerprint: string): Promise<AlertEventEntity[]> {
    return this.repo.find({ fingerprint } as FilterQuery<AlertEventEntity>, { orderBy: { startedAt: 'desc' } })
  }

  findOpenByRule(alertRuleId: string, fingerprint: string): Promise<AlertEventEntity | null> {
    return this.repo.findOne({ alertRuleId, fingerprint, status: { $in: ['FIRING', 'ACKNOWLEDGED'] } } as unknown as FilterQuery<AlertEventEntity>)
  }

  find(where: Record<string, unknown> = {}): Promise<AlertEventEntity[]> {
    return this.repo.find(where as FilterQuery<AlertEventEntity>, { orderBy: { startedAt: 'desc' } })
  }

  create(data: Record<string, unknown>): Promise<AlertEventEntity> {
    return this.repo.create(data)
  }

  update(id: string, data: Record<string, unknown>): Promise<AlertEventEntity> {
    return this.repo.update(id, data)
  }
}
