import { Entity, Index, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy'
import { BaseEntity, FIELD_LENGTH } from '@comlino/core/database'
import { createEntityId } from '@comlino/core/id'

/** Request log summary: scalar dimensions plus JSON evidence snapshots. */
@Entity({ tableName: 'nm_request_log' })
@Unique({ name: 'uk_rlog_request_id', properties: ['requestId'] })
export class RequestLogEntity extends BaseEntity {
  @PrimaryKey({ type: 'string', length: FIELD_LENGTH.id })
  requestLogId: string = createEntityId(RequestLogEntity)

  @Property({ type: 'string', length: FIELD_LENGTH.small })
  requestId!: string

  @Index({ name: 'idx_rlog_trace' })
  @Property({ type: 'string', length: FIELD_LENGTH.small, nullable: true })
  traceId?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  source: string = 'GATEWAY'

  @Index({ name: 'idx_rlog_client_time', properties: ['clientId', 'requestedAt'] })
  @Property({ type: 'string', length: FIELD_LENGTH.id, nullable: true })
  clientId?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.id, nullable: true })
  appKeyId?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.id, nullable: true })
  routeId?: string | null

  @Index({ name: 'idx_rlog_route_time', properties: ['routeCode', 'requestedAt'] })
  @Property({ type: 'string', length: FIELD_LENGTH.small, nullable: true })
  routeCode?: string | null

  @Index({ name: 'idx_rlog_provider_model_time', properties: ['providerModelId', 'requestedAt'] })
  @Property({ type: 'string', length: FIELD_LENGTH.id, nullable: true })
  providerModelId?: string | null

  @Index({ name: 'idx_rlog_family_time', properties: ['modelFamily', 'requestedAt'] })
  @Property({ type: 'string', length: FIELD_LENGTH.large, nullable: true })
  modelFamily?: string | null

  @Index({ name: 'idx_rlog_provider_time', properties: ['providerId', 'requestedAt'] })
  @Property({ type: 'string', length: FIELD_LENGTH.id, nullable: true })
  providerId?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.small, nullable: true })
  protocolIn?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.small, nullable: true })
  protocolOut?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.small, nullable: true })
  operation?: string | null

  @Property({ type: 'boolean' })
  stream: boolean = false

  @Index({ name: 'idx_rlog_status_time', properties: ['status', 'requestedAt'] })
  @Property({ type: 'string', length: FIELD_LENGTH.tiny })
  status: string = 'SUCCESS'

  @Property({ type: 'integer', nullable: true })
  httpStatus?: number | null

  @Property({ type: 'string', length: FIELD_LENGTH.small, nullable: true })
  errorCode?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.small, nullable: true })
  errorType?: string | null

  @Property({ type: 'integer', nullable: true })
  latencyMs?: number | null

  @Property({ type: 'integer', nullable: true })
  ttftMs?: number | null

  @Property({ type: 'integer' })
  attempts: number = 1

  @Property({ type: 'boolean' })
  failover: boolean = false

  @Property({ type: 'bigint' })
  inputTokens: number = 0

  @Property({ type: 'bigint' })
  outputTokens: number = 0

  @Property({ type: 'bigint' })
  totalTokens: number = 0

  @Property({ type: 'decimal', precision: 20, scale: 8, nullable: true })
  cost?: string | null

  @Property({ type: 'decimal', precision: 20, scale: 8, nullable: true })
  billed?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.tiny, nullable: true })
  currency?: string | null

  @Property({ type: 'boolean' })
  priced: boolean = false

  @Index({ name: 'idx_rlog_time' })
  @Property({ type: 'datetime' })
  requestedAt: Date = new Date()

  @Property({ type: 'datetime', nullable: true })
  completedAt?: Date | null

  @Index({ name: 'idx_rlog_session', properties: ['sessionId', 'requestedAt'] })
  @Property({ type: 'string', length: FIELD_LENGTH.medium, nullable: true })
  sessionId?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.medium, nullable: true })
  agent?: string | null

  @Property({ type: 'string', length: FIELD_LENGTH.medium, nullable: true })
  project?: string | null

  @Property({ type: 'json', nullable: true })
  subjectJson?: Record<string, unknown> | null

  @Property({ type: 'json', nullable: true })
  usageJson?: Record<string, unknown> | null

  @Property({ type: 'json', nullable: true })
  costJson?: Record<string, unknown> | null

  @Property({ type: 'json', nullable: true })
  traceJson?: Record<string, unknown> | null

  @Property({ type: 'json', nullable: true })
  metaJson?: Record<string, unknown> | null

  @Property({ type: 'json', nullable: true })
  detailRefJson?: Record<string, unknown> | null

  static override idPrefix(): string {
    return 'rlg'
  }
}
