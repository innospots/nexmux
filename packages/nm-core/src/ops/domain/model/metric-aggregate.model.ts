import type { MetricAggregateEntity } from '../entity/metric-aggregate.entity.js'

export interface MetricAggregateModel {
  metricAggregateId: string
  bucket: string
  bucketStart: string
  dimensionType: string
  dimensionKey: string
  metrics: Record<string, unknown>
  updatedAt: string
}

export function toMetricAggregateModel(entity: MetricAggregateEntity): MetricAggregateModel {
  return {
    metricAggregateId: entity.metricAggregateId,
    bucket: entity.bucket,
    bucketStart: new Date(entity.bucketStart).toISOString(),
    dimensionType: entity.dimensionType,
    dimensionKey: entity.dimensionKey,
    metrics: entity.metricsJson ?? {},
    updatedAt: new Date(entity.updatedAt).toISOString()
  }
}
