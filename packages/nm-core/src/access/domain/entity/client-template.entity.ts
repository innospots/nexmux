import { Entity, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy'
import { BaseEntity, FIELD_LENGTH } from '@comlino/core/database'
import { createEntityId } from '@comlino/core/id'

/** Reusable gateway template snapshot (never contains secrets). */
@Entity({ tableName: 'nm_client_template' })
@Unique({ name: 'uk_ctemplate_code', properties: ['code'] })
export class ClientTemplateEntity extends BaseEntity {
  @PrimaryKey({ type: 'string', length: FIELD_LENGTH.id })
  clientTemplateId: string = createEntityId(ClientTemplateEntity)

  @Property({ type: 'string', length: FIELD_LENGTH.small })
  code!: string

  @Property({ type: 'string', length: FIELD_LENGTH.medium, nullable: true })
  name?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.xlarge, nullable: true })
  description?: string | null

  @Property({ type: 'json', nullable: true })
  snapshotJson?: Record<string, unknown> | null

  @Property({ type: 'string', length: FIELD_LENGTH.small })
  createdBy: string = 'system'

  static override idPrefix(): string {
    return 'ctp'
  }
}
