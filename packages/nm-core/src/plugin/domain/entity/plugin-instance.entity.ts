import { Entity, Index, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy'
import { BaseEntity, FIELD_LENGTH } from '@comlino/core/database'
import { createEntityId } from '@comlino/core/id'

/** Installed plugin instance configuration, secrets refs and auth state. */
@Entity({ tableName: 'nm_plugin_instance' })
@Unique({ name: 'uk_plugin_instance', properties: ['pluginId', 'instanceKey'] })
export class PluginInstanceEntity extends BaseEntity {
  @PrimaryKey({ type: 'string', length: FIELD_LENGTH.id })
  pluginInstanceId: string = createEntityId(PluginInstanceEntity)

  @Property({ type: 'string', length: FIELD_LENGTH.medium })
  pluginId!: string

  @Property({ type: 'string', length: FIELD_LENGTH.short, nullable: true })
  pluginVersion?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.medium, nullable: true })
  artifactDigest?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.small })
  instanceKey: string = 'default'

  @Property({ type: 'string', length: FIELD_LENGTH.medium, nullable: true })
  displayName?: string | null

  @Index({ name: 'idx_plugin_instance_status' })
  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  status: string = 'INSTALLED'

  @Property({ type: 'json', nullable: true })
  configJson?: Record<string, unknown> | null

  @Property({ type: 'json', nullable: true })
  secretRefsJson?: Record<string, unknown> | null

  @Property({ type: 'json', nullable: true })
  secretCipherJson?: Record<string, unknown> | null

  @Property({ type: 'json', nullable: true })
  authJson?: Record<string, unknown> | null

  @Property({ type: 'string', length: FIELD_LENGTH.xlarge, nullable: true })
  lastError?: string | null

  @Property({ type: 'datetime', nullable: true })
  installedAt?: Date | null

  @Property({ type: 'datetime', nullable: true })
  configuredAt?: Date | null

  @Property({ type: 'datetime', nullable: true })
  authorizedAt?: Date | null

  @Property({ type: 'string', length: FIELD_LENGTH.small, nullable: true })
  updatedBy?: string | null

  static override idPrefix(): string {
    return 'pin'
  }
}
