import { Entity, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy'
import { BaseEntity, FIELD_LENGTH } from '@comlino/core/database'
import { createEntityId } from '@comlino/core/id'

/** Pre-aggregated metric bucket by time/dimension. */
@Entity({ tableName: 'nm_metric_aggregate' })
@Unique({ name: 'uk_magg_bucket_type_key', properties: ['bucket', 'bucketStart', 'dimensionType', 'dimensionKey'] })
export class MetricAggregateEntity extends BaseEntity {
  @PrimaryKey({ type: 'string', length: FIELD_LENGTH.id })
  metricAggregateId: string = createEntityId(MetricAggregateEntity)

  @Property({ type: 'string', length: FIELD_LENGTH.flag })
  bucket!: string

  @Property({ type: 'datetime' })
  bucketStart!: Date

  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  dimensionType!: string

  @Property({ type: 'string', length: FIELD_LENGTH.medium })
  dimensionKey!: string

  @Property({ type: 'json' })
  metricsJson!: Record<string, unknown>

  static override idPrefix(): string {
    return 'mag'
  }
}
