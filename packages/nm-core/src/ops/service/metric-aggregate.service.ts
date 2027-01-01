import type { DatabaseService } from '@comlino/core/database'
import {
  toMetricAggregateModel,
  type MetricAggregateModel
} from '../domain/model/metric-aggregate.model.js'
import { MetricAggregateRepository } from '../repository/metric-aggregate.repository.js'

export interface MetricAggregateUpsert {
  bucket: 'MINUTE' | 'HOUR' | 'DAY' | string
  bucketStart: Date
  dimensionType: string
  dimensionKey: string
  metrics: Record<string, unknown>
}

/** Idempotent metric bucket upsert and range queries for nm_metric_aggregate. */
export class MetricAggregateService {
  private readonly repo: MetricAggregateRepository

  constructor(db: DatabaseService) {
    this.repo = new MetricAggregateRepository(db)
  }

  async upsert(input: MetricAggregateUpsert): Promise<MetricAggregateModel> {
    const existing = await this.repo.findOne(input.bucket, input.bucketStart, input.dimensionType, input.dimensionKey)
    if (existing) {
      return toMetricAggregateModel(await this.repo.update(existing.metricAggregateId, { metricsJson: input.metrics }))
    }
    return toMetricAggregateModel(
      await this.repo.create({
        bucket: input.bucket,
        bucketStart: input.bucketStart,
        dimensionType: input.dimensionType,
        dimensionKey: input.dimensionKey,
        metricsJson: input.metrics
      })
    )
  }

  async list(filter: { bucket?: string; dimensionType?: string; from?: Date; to?: Date } = {}): Promise<MetricAggregateModel[]> {
    const where: Record<string, unknown> = {}
    if (filter.bucket) where.bucket = filter.bucket
    if (filter.dimensionType) where.dimensionType = filter.dimensionType
    if (filter.from || filter.to) {
      where.bucketStart = {
        ...(filter.from ? { $gte: filter.from } : {}),
        ...(filter.to ? { $lte: filter.to } : {})
      }
    }
    return (await this.repo.find(where)).map(toMetricAggregateModel)
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const rows = await this.repo.findBefore(cutoff)
    let removed = 0
    for (const row of rows) {
      if (await this.repo.deleteById(row.metricAggregateId)) removed += 1
    }
    return removed
  }
}
