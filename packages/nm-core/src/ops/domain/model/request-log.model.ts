import type { RequestLogEntity } from '../entity/request-log.entity.js'

export interface RequestLogModel {
  requestLogId: string
  requestId: string
  traceId: string | null
  source: string
  clientId: string | null
  appKeyId: string | null
  routeId: string | null
  routeCode: string | null
  providerModelId: string | null
  modelFamily: string | null
  providerId: string | null
  protocolIn: string | null
  protocolOut: string | null
  operation: string | null
  stream: boolean
  status: string
  httpStatus: number | null
  errorCode: string | null
  errorType: string | null
  latencyMs: number | null
  ttftMs: number | null
  attempts: number
  failover: boolean
  inputTokens: number
  outputTokens: number
  totalTokens: number
  cost: string | null
  billed: string | null
  currency: string | null
  priced: boolean
  requestedAt: string
  completedAt: string | null
  sessionId: string | null
  agent: string | null
  project: string | null
  subject: Record<string, unknown> | null
  usage: Record<string, unknown> | null
  costDetail: Record<string, unknown> | null
  trace: Record<string, unknown> | null
  meta: Record<string, unknown> | null
  detailRef: Record<string, unknown> | null
  createdAt: string
  updatedAt: string
}

export interface RequestLogInput {
  requestId: string
  traceId?: string | null
  source?: string
  clientId?: string | null
  appKeyId?: string | null
  routeId?: string | null
  routeCode?: string | null
  providerModelId?: string | null
  modelFamily?: string | null
  providerId?: string | null
  protocolIn?: string | null
  protocolOut?: string | null
  operation?: string | null
  stream?: boolean
  status?: string
  httpStatus?: number | null
  errorCode?: string | null
  errorType?: string | null
  latencyMs?: number | null
  ttftMs?: number | null
  attempts?: number
  failover?: boolean
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
  cost?: string | null
  billed?: string | null
  currency?: string | null
  priced?: boolean
  requestedAt?: Date
  completedAt?: Date | null
  sessionId?: string | null
  agent?: string | null
  project?: string | null
  subjectJson?: Record<string, unknown> | null
  usageJson?: Record<string, unknown> | null
  costJson?: Record<string, unknown> | null
  traceJson?: Record<string, unknown> | null
  metaJson?: Record<string, unknown> | null
  detailRefJson?: Record<string, unknown> | null
}

export function toRequestLogModel(entity: RequestLogEntity): RequestLogModel {
  return {
    requestLogId: entity.requestLogId,
    requestId: entity.requestId,
    traceId: entity.traceId ?? null,
    source: entity.source,
    clientId: entity.clientId ?? null,
    appKeyId: entity.appKeyId ?? null,
    routeId: entity.routeId ?? null,
    routeCode: entity.routeCode ?? null,
    providerModelId: entity.providerModelId ?? null,
    modelFamily: entity.modelFamily ?? null,
    providerId: entity.providerId ?? null,
    protocolIn: entity.protocolIn ?? null,
    protocolOut: entity.protocolOut ?? null,
    operation: entity.operation ?? null,
    stream: entity.stream,
    status: entity.status,
    httpStatus: entity.httpStatus ?? null,
    errorCode: entity.errorCode ?? null,
    errorType: entity.errorType ?? null,
    latencyMs: entity.latencyMs ?? null,
    ttftMs: entity.ttftMs ?? null,
    attempts: entity.attempts,
    failover: entity.failover,
    inputTokens: Number(entity.inputTokens ?? 0),
    outputTokens: Number(entity.outputTokens ?? 0),
    totalTokens: Number(entity.totalTokens ?? 0),
    cost: entity.cost ?? null,
    billed: entity.billed ?? null,
    currency: entity.currency ?? null,
    priced: entity.priced,
    requestedAt: new Date(entity.requestedAt).toISOString(),
    completedAt: entity.completedAt ? new Date(entity.completedAt).toISOString() : null,
    sessionId: entity.sessionId ?? null,
    agent: entity.agent ?? null,
    project: entity.project ?? null,
    subject: entity.subjectJson ?? null,
    usage: entity.usageJson ?? null,
    costDetail: entity.costJson ?? null,
    trace: entity.traceJson ?? null,
    meta: entity.metaJson ?? null,
    detailRef: entity.detailRefJson ?? null,
    createdAt: new Date(entity.createdAt).toISOString(),
    updatedAt: new Date(entity.updatedAt).toISOString()
  }
}
