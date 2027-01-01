import { Entity, PrimaryKey, Property } from '@mikro-orm/decorators/legacy'
import { AuditableEntity, FIELD_LENGTH } from '@comlino/core/database'
import { createEntityId } from '@comlino/core/id'

/** Alert rule definition. */
@Entity({ tableName: 'nm_alert_rule' })
export class AlertRuleEntity extends AuditableEntity {
  @PrimaryKey({ type: 'string', length: FIELD_LENGTH.id })
  alertRuleId: string = createEntityId(AlertRuleEntity)

  @Property({ type: 'string', length: FIELD_LENGTH.medium })
  name!: string

  @Property({ type: 'string', length: FIELD_LENGTH.small })
  metric!: string

  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  operator!: string

  @Property({ type: 'decimal', precision: 20, scale: 8 })
  threshold!: string

  @Property({ type: 'integer' })
  windowSeconds!: number

  @Property({ type: 'json', nullable: true })
  dimensionJson?: Record<string, unknown> | null

  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  severity!: string

  @Property({ type: 'boolean' })
  enabled: boolean = true

  @Property({ type: 'json', nullable: true })
  notifyChannelsJson?: Record<string, unknown>[] | null

  static override idPrefix(): string {
    return 'alr'
  }
}
