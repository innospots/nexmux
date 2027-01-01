import type { FilterQuery } from '@mikro-orm/core'
import { type DataRepository, type DatabaseService } from '@comlino/core/database'
import { MetricAggregateEntity } from '../domain/entity/metric-aggregate.entity.js'

/** Global repository for nm_metric_aggregate buckets. */
export class MetricAggregateRepository {
  private readonly repo: DataRepository<MetricAggregateEntity>

  constructor(db: DatabaseService) {
    this.repo = db.globalRepository(MetricAggregateEntity, {
      idField: 'metricAggregateId',
      creatableFields: ['bucket', 'bucketStart', 'dimensionType', 'dimensionKey', 'metricsJson'],
      updatableFields: ['metricsJson'],
      allowedSorts: ['bucketStart', 'dimensionType', 'dimensionKey']
    })
  }

  findOne(bucket: string, bucketStart: Date, dimensionType: string, dimensionKey: string): Promise<MetricAggregateEntity | null> {
    return this.repo.findOne({ bucket, bucketStart, dimensionType, dimensionKey })
  }

  find(where: Record<string, unknown> = {}): Promise<MetricAggregateEntity[]> {
    return this.repo.find(where as FilterQuery<MetricAggregateEntity>, { orderBy: { bucketStart: 'asc' } })
  }

  create(data: Record<string, unknown>): Promise<MetricAggregateEntity> {
    return this.repo.create(data)
  }

  update(metricAggregateId: string, data: Record<string, unknown>): Promise<MetricAggregateEntity> {
    return this.repo.update(metricAggregateId, data)
  }

  findBefore(cutoff: Date): Promise<MetricAggregateEntity[]> {
    return this.find({ bucketStart: { $lt: cutoff } })
  }

  async deleteById(metricAggregateId: string): Promise<boolean> {
    return this.repo.delete(metricAggregateId)
  }
}
