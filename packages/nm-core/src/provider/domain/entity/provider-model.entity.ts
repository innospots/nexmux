import { Entity, Index, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy'
import { BaseEntity, FIELD_LENGTH } from '@comlino/core/database'
import { createEntityId } from '@comlino/core/id'

/** Provider model catalog entry (the callable model instance). */
@Entity({ tableName: 'nm_provider_model' })
@Unique({ name: 'uk_pmodel_provider_upstream', properties: ['providerId', 'upstreamModelId'] })
export class ProviderModelEntity extends BaseEntity {
  @PrimaryKey({ type: 'string', length: FIELD_LENGTH.id })
  providerModelId: string = createEntityId(ProviderModelEntity)

  @Index({ name: 'idx_pmodel_provider_enabled' })
  @Property({ type: 'string', length: FIELD_LENGTH.id })
  providerId!: string

  @Property({ type: 'string', length: FIELD_LENGTH.large })
  upstreamModelId!: string

  @Index({ name: 'idx_pmodel_family_enabled' })
  @Property({ type: 'string', length: FIELD_LENGTH.large })
  modelFamily!: string

  @Property({ type: 'string', length: FIELD_LENGTH.large, nullable: true })
  displayName?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.small, nullable: true })
  series?: string | null

  @Property({ type: 'integer', nullable: true })
  contextWindow?: number | null

  @Property({ type: 'integer', nullable: true })
  maxOutput?: number | null

  @Property({ type: 'boolean' })
  enabled: boolean = true

  @Property({ type: 'boolean' })
  isCustom: boolean = false

  @Property({ type: 'datetime', nullable: true })
  syncedAt?: Date | null

  @Property({ type: 'json', nullable: true })
  configJson?: Record<string, unknown> | null

  @Index({ name: 'idx_pmodel_cost_book' })
  @Property({ type: 'string', length: FIELD_LENGTH.small, nullable: true })
  costPriceBookCode?: string | null

  @Property({ type: 'decimal', precision: 12, scale: 4, nullable: true })
  costRate?: string | null

  static override idPrefix(): string {
    return 'pmd'
  }
}
