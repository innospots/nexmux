import { Entity, Index, PrimaryKey, Property } from '@mikro-orm/decorators/legacy'
import { BaseEntity, FIELD_LENGTH } from '@comlino/core/database'
import { createEntityId } from '@comlino/core/id'

/** Alert event lifecycle row. */
@Entity({ tableName: 'nm_alert_event' })
export class AlertEventEntity extends BaseEntity {
  @PrimaryKey({ type: 'string', length: FIELD_LENGTH.id })
  alertEventId: string = createEntityId(AlertEventEntity)

  @Index({ name: 'idx_alert_event_rule_status', properties: ['alertRuleId', 'status'] })
  @Property({ type: 'string', length: FIELD_LENGTH.id })
  alertRuleId!: string

  @Property({ type: 'string', length: FIELD_LENGTH.medium })
  fingerprint!: string

  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  status: string = 'FIRING'

  @Property({ type: 'decimal', precision: 20, scale: 8 })
  value!: string

  @Property({ type: 'decimal', precision: 20, scale: 8 })
  threshold!: string

  @Property({ type: 'json', nullable: true })
  dimensionJson?: Record<string, unknown> | null

  @Index({ name: 'idx_alert_event_started' })
  @Property({ type: 'datetime' })
  startedAt: Date = new Date()

  @Property({ type: 'datetime', nullable: true })
  resolvedAt?: Date | null

  @Property({ type: 'datetime', nullable: true })
  lastEvaluatedAt?: Date | null

  @Property({ type: 'string', length: FIELD_LENGTH.xlarge, nullable: true })
  summary?: string | null

  @Property({ type: 'json', nullable: true })
  notifyStateJson?: Record<string, unknown> | null

  static override idPrefix(): string {
    return 'ale'
  }
}
