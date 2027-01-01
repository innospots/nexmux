import type { Readable } from 'node:stream'
import type { ConfigSnapshot } from '@nexmux/nm-core'

export type GatewayProtocol = 'openai-chat' | 'openai-responses' | 'anthropic-messages' | 'openai-embeddings'

export interface GatewayHttpRequest {
  method: string
  path: string
  headers: Record<string, string | string[] | undefined>
  body: unknown
  requestId: string
  signal?: AbortSignal
  raw?: unknown
}

export interface GatewayHttpResponse {
  statusCode: number
  headers: Record<string, string>
  body: string | Buffer | Readable | undefined
}

export interface GatewayInvocation {
  headers: Record<string, string | string[] | undefined>
  body?: unknown
  requestId: string
  requestPath?: string
  signal?: AbortSignal
  expectedClientCode?: string
}

export interface GatewayNativeResponse {
  statusCode: number
  headers: Record<string, string>
  body: string | Buffer | import('node:stream').Readable | undefined
}

export interface GatewayRouteMeta {
  id: string
  method: 'GET' | 'POST'
  path: string
  protocol: GatewayProtocol | 'models'
  access: 'appkey'
  responseMode: 'json' | 'sse'
  summary: string
  tags: readonly string[]
  schema?: Record<string, unknown>
}

export interface AuthenticatedClient {
  clientId: string
  clientCode: string
  appKeyId: string
  snapshot: ConfigSnapshot
}

export interface ResolvedRoute {
  routeId: string
  code: string
  alias: string
  name: string
  protocol: string | null
  path: string | null
  strategy: string | null
  config: Record<string, unknown>
  members: Array<Record<string, unknown>>
}

export type RequestLogDraft = {
  requestId: string
  traceId?: string | null
  status: 'SUCCESS' | 'ERROR' | 'UNFINISHED' | 'CANCELLED'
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
  requestedAt: Date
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
