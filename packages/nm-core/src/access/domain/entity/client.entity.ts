import { Entity, Index, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy'
import { AuditableEntity, FIELD_LENGTH } from '@comlino/core/database'
import { createEntityId } from '@comlino/core/id'

/** Gateway/client master data with embedded policy rules in `config_json`. */
@Entity({ tableName: 'nm_client' })
@Unique({ name: 'uk_client_code', properties: ['code'] })
export class ClientEntity extends AuditableEntity {
  @PrimaryKey({ type: 'string', length: FIELD_LENGTH.id })
  clientId: string = createEntityId(ClientEntity)

  @Property({ type: 'string', length: FIELD_LENGTH.small })
  code!: string

  @Property({ type: 'string', length: FIELD_LENGTH.medium })
  name!: string

  @Property({ type: 'string', length: FIELD_LENGTH.medium, nullable: true })
  customerName?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.short, nullable: true })
  gatewayType?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.small, nullable: true })
  gatewayTypeLabel?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.xlarge, nullable: true })
  description?: string | null

  @Property({ type: 'json', nullable: true })
  externalProtocolsJson?: string[] | null

  @Property({ type: 'string', length: FIELD_LENGTH.large, nullable: true })
  externalPath?: string | null

  @Property({ type: 'boolean' })
  allowModelList: boolean = false

  @Property({ type: 'json', nullable: true })
  configJson?: Record<string, unknown> | null

  @Index({ name: 'idx_client_status' })
  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  status: string = 'ENABLED'

  @Property({ type: 'datetime', nullable: true })
  expiresAt?: Date | null

  @Property({ type: 'string', length: FIELD_LENGTH.id, nullable: true })
  clientTemplateId?: string | null

  @Property({ type: 'datetime', nullable: true })
  lastUsedAt?: Date | null

  static override idPrefix(): string {
    return 'clt'
  }
}
