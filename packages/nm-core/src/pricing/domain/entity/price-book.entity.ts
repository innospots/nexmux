import { Entity, Index, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy'
import { BaseEntity, FIELD_LENGTH } from '@comlino/core/database'
import { createEntityId } from '@comlino/core/id'

/** Versioned price book; business tables reference `code` and resolve the ACTIVE version. */
@Entity({ tableName: 'nm_price_book' })
@Unique({ name: 'uk_pbook_code_version', properties: ['code', 'versionNo'] })
export class PriceBookEntity extends BaseEntity {
  @PrimaryKey({ type: 'string', length: FIELD_LENGTH.id })
  priceBookId: string = createEntityId(PriceBookEntity)

  @Property({ type: 'string', length: FIELD_LENGTH.small })
  code!: string

  @Property({ type: 'string', length: FIELD_LENGTH.medium, nullable: true })
  name?: string | null

  @Index({
    name: 'idx_pbook_domain_purpose_status',
    properties: ['priceDomain', 'purpose', 'status', 'effectiveAt']
  })
  @Property({ type: 'string', length: FIELD_LENGTH.short })
  priceDomain!: string

  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  purpose!: string

  @Property({ type: 'integer', fieldName: 'version' })
  versionNo!: number

  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  status: string = 'DRAFT'

  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  pricingUnit: string = 'CURRENCY'

  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  currency!: string

  @Property({ type: 'datetime', nullable: true })
  effectiveAt?: Date | null

  @Property({ type: 'json' })
  tiersJson!: Record<string, unknown>[]

  @Property({ type: 'json', nullable: true })
  timeRulesJson?: Record<string, unknown>[] | null

  @Property({ type: 'string', length: FIELD_LENGTH.xlarge, nullable: true })
  note?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.small })
  createdBy: string = 'system'

  static override idPrefix(): string {
    return 'pbr'
  }
}
