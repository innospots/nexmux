import { Entity, Index, PrimaryKey, Property } from '@mikro-orm/decorators/legacy'
import { BaseEntity, FIELD_LENGTH } from '@comlino/core/database'
import { createEntityId } from '@comlino/core/id'

/** Provider credential material; only ciphertext and hints are persisted. */
@Entity({ tableName: 'nm_provider_credential' })
export class ProviderCredentialEntity extends BaseEntity {
  @PrimaryKey({ type: 'string', length: FIELD_LENGTH.id })
  credentialId: string = createEntityId(ProviderCredentialEntity)

  @Index({ name: 'idx_pcred_provider_status' })
  @Property({ type: 'string', length: FIELD_LENGTH.id })
  providerId!: string

  @Property({ type: 'string', length: FIELD_LENGTH.medium, nullable: true })
  name?: string | null

  @Property({ type: 'text' })
  secretCipher!: string

  @Property({ type: 'string', length: FIELD_LENGTH.tiny, nullable: true })
  secretHint?: string | null

  @Property({ type: 'integer' })
  keyVersion: number = 1

  @Property({ type: 'integer' })
  weight: number = 100

  @Property({ type: 'integer', nullable: true })
  priority?: number | null

  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  status: string = 'ENABLED'

  @Property({ type: 'datetime', nullable: true })
  expiresAt?: Date | null

  @Property({ type: 'datetime', nullable: true })
  lastUsedAt?: Date | null

  @Property({ type: 'datetime', nullable: true })
  lastVerifiedAt?: Date | null

  @Property({ type: 'json', nullable: true })
  extraJson?: Record<string, unknown> | null

  static override idPrefix(): string {
    return 'pcr'
  }
}
