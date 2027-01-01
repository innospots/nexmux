import { Entity, Index, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy'
import { BaseEntity, FIELD_LENGTH } from '@comlino/core/database'
import { createEntityId } from '@comlino/core/id'

/** Immutable published route snapshot. */
@Entity({ tableName: 'nm_route_version' })
@Unique({ name: 'uk_rver_route_version', properties: ['routeId', 'versionNo'] })
export class RouteVersionEntity extends BaseEntity {
  @PrimaryKey({ type: 'string', length: FIELD_LENGTH.id })
  routeVersionId: string = createEntityId(RouteVersionEntity)

  @Index({ name: 'idx_rver_route_status', properties: ['routeId', 'status'] })
  @Property({ type: 'string', length: FIELD_LENGTH.id })
  routeId!: string

  @Property({ type: 'integer', fieldName: 'version' })
  versionNo!: number

  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  status: string = 'PUBLISHED'

  @Property({ type: 'json' })
  snapshotJson!: Record<string, unknown>

  @Property({ type: 'string', length: FIELD_LENGTH.xlarge, nullable: true })
  changeSummary?: string | null

  @Property({ type: 'integer', nullable: true })
  basedOnVersion?: number | null

  @Property({ type: 'string', length: FIELD_LENGTH.small })
  createdBy: string = 'system'

  @Property({ type: 'datetime', nullable: true })
  publishedAt?: Date | null

  static override idPrefix(): string {
    return 'rts'
  }
}
