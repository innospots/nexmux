import { Entity, Index, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy'
import { AuditableEntity, FIELD_LENGTH } from '@comlino/core/database'
import { createEntityId } from '@comlino/core/id'

/** Provider master data and connection/advanced configuration. */
@Entity({ tableName: 'nm_provider' })
@Unique({ name: 'uk_provider_code', properties: ['code'] })
export class ProviderEntity extends AuditableEntity {
  @PrimaryKey({ type: 'string', length: FIELD_LENGTH.id })
  providerId: string = createEntityId(ProviderEntity)

  @Property({ type: 'string', length: FIELD_LENGTH.small })
  code!: string

  @Property({ type: 'string', length: FIELD_LENGTH.medium })
  name!: string

  @Property({ type: 'string', length: FIELD_LENGTH.medium, nullable: true })
  icon?: string | null

  @Index({ name: 'idx_provider_category' })
  @Property({ type: 'string', length: FIELD_LENGTH.short, nullable: true })
  category?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.xlarge, nullable: true })
  description?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.small })
  protocol!: string

  @Property({ type: 'string', length: FIELD_LENGTH.xlarge })
  baseUrl!: string

  @Index({ name: 'idx_provider_status' })
  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  status: string = 'ENABLED'

  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  keyStatus: string = 'pending'

  @Property({ type: 'boolean' })
  available: boolean = false

  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  healthStatus: string = 'unknown'

  @Property({ type: 'datetime', nullable: true })
  healthCheckedAt?: Date | null

  @Property({ type: 'datetime', nullable: true })
  modelsSyncedAt?: Date | null

  @Property({ type: 'string', length: FIELD_LENGTH.small, nullable: true })
  sourceTemplate?: string | null

  @Property({ type: 'json', nullable: true })
  advancedJson?: Record<string, unknown> | null

  static override idPrefix(): string {
    return 'prv'
  }
}
