import { Entity, Index, PrimaryKey, Property } from '@mikro-orm/decorators/legacy'
import { BaseEntity, FIELD_LENGTH } from '@comlino/core/database'
import { createEntityId } from '@comlino/core/id'

/** AppKey credential material; secret plaintext is never persisted. */
@Entity({ tableName: 'nm_client_app_key' })
export class ClientAppKeyEntity extends BaseEntity {
  @PrimaryKey({ type: 'string', length: FIELD_LENGTH.id })
  appKeyId: string = createEntityId(ClientAppKeyEntity)

  @Index({ name: 'idx_cak_client_status', properties: ['clientId', 'status'] })
  @Property({ type: 'string', length: FIELD_LENGTH.id })
  clientId!: string

  @Property({ type: 'string', length: FIELD_LENGTH.medium, nullable: true })
  name?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.large })
  secretHash!: string

  @Property({ type: 'string', length: FIELD_LENGTH.tiny, nullable: true })
  secretHint?: string | null

  @Property({ type: 'integer' })
  secretVersion: number = 1

  @Property({ type: 'boolean' })
  isDefault: boolean = false

  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  status: string = 'ACTIVE'

  @Property({ type: 'datetime', nullable: true })
  expiresAt?: Date | null

  @Property({ type: 'datetime', nullable: true })
  lastUsedAt?: Date | null

  @Property({ type: 'string', length: FIELD_LENGTH.small, nullable: true })
  lastUsedIp?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.small })
  createdBy: string = 'system'

  @Property({ type: 'datetime', nullable: true })
  rotatedAt?: Date | null

  @Property({ type: 'datetime', nullable: true })
  revokedAt?: Date | null

  static override idPrefix(): string {
    return 'cak'
  }
}
