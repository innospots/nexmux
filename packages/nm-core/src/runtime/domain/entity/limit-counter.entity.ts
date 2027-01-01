import { Entity, Index, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy'
import { BaseEntity, FIELD_LENGTH } from '@comlino/core/database'
import { createEntityId } from '@comlino/core/id'

/** Shared multi-instance rate-limit/quota window counter. */
@Entity({ tableName: 'nm_limit_counter' })
@Unique({ name: 'uk_limit_counter_key', properties: ['counterKey'] })
export class LimitCounterEntity extends BaseEntity {
  @PrimaryKey({ type: 'string', length: FIELD_LENGTH.id })
  counterId: string = createEntityId(LimitCounterEntity)

  @Property({ type: 'string', length: FIELD_LENGTH.large })
  counterKey!: string

  @Property({ type: 'decimal', precision: 20, scale: 8 })
  used: string = '0'

  @Property({ type: 'datetime' })
  windowStart!: Date

  @Index({ name: 'idx_limit_counter_expires' })
  @Property({ type: 'datetime' })
  expiresAt!: Date

  static override idPrefix(): string {
    return 'lmc'
  }
}
