import { Entity, Index, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy'
import { AuditableEntity, FIELD_LENGTH } from '@comlino/core/database'
import { createEntityId } from '@comlino/core/id'

/** Route aggregate root: metadata + current draft configuration. */
@Entity({ tableName: 'nm_route' })
@Unique({ name: 'uk_route_code', properties: ['code'] })
@Unique({ name: 'uk_route_alias', properties: ['alias'] })
export class RouteEntity extends AuditableEntity {
  @PrimaryKey({ type: 'string', length: FIELD_LENGTH.id })
  routeId: string = createEntityId(RouteEntity)

  @Property({ type: 'string', length: FIELD_LENGTH.small })
  code!: string

  @Property({ type: 'string', length: FIELD_LENGTH.medium })
  name!: string

  @Property({ type: 'string', length: FIELD_LENGTH.medium })
  alias!: string

  @Property({ type: 'string', length: FIELD_LENGTH.xxlarge, nullable: true })
  remark?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  type: string = 'single'

  @Property({ type: 'string', length: FIELD_LENGTH.large, nullable: true })
  path?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.small, nullable: true })
  protocol?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.small, nullable: true })
  operation?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.short, nullable: true })
  strategy?: string | null

  @Index({ name: 'idx_route_status' })
  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  status: string = 'DRAFT'

  @Property({ type: 'json', nullable: true })
  configJson?: Record<string, unknown> | null

  @Property({ type: 'string', length: FIELD_LENGTH.id, nullable: true })
  currentRouteVersionId?: string | null

  @Property({ type: 'datetime', nullable: true })
  publishedAt?: Date | null

  @Property({ type: 'string', length: FIELD_LENGTH.small, nullable: true })
  publishedBy?: string | null

  @Property({ type: 'boolean' })
  hasUnpublishedChanges: boolean = true

  static override idPrefix(): string {
    return 'rte'
  }
}
