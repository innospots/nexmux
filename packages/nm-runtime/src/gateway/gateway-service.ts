import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import {
  AppKeySecretHasher,
  assertSafeOutboundUrl,
  privateOutboundAllowed,
  CredentialCipher,
  appKeyHasherFromEnv,
  credentialCipherFromEnv,
  type ConfigSnapshot
} from '@nexmux/nm-core'
import { AppKeyAuthenticator } from '../auth/app-key-authenticator.js'
import { calculateBilling as billingCalculate } from '../billing/pricing.js'
import type { SnapshotManager } from '../snapshot/snapshot-manager.js'
import { RuntimeTelemetry, type GatewayTelemetryEvent } from '../telemetry/runtime-telemetry.js'
import { childTraceparent, resolveTraceContext, type TraceContext } from '../telemetry/trace-context.js'
import {
  buildUpstream,
  isBuiltinUpstreamProtocol,
  normalizeUpstreamProtocol,
  parseInbound,
  parseUpstreamResponse,
  parseUpstreamStreamEvent,
  serializeResponse,
  serializeStreamEvent,
  type UpstreamProtocol
} from '../protocol/registry.js'
import {
  estimateTokens,
  mergeUsage,
  type GatewayRequestIR,
  type GatewayResponseIR,
  type MessageIR,
  type SerializedSseEvent,
  type StreamEventIR,
  type ToolCallIR,
  type Usage
} from '../protocol/ir.js'
import {
  buildEmbeddingsUpstream,
  parseEmbeddingsInbound,
  parseEmbeddingsResponse,
  serializeEmbeddingsResponse,
  type EmbeddingsRequestIR,
  type EmbeddingsResponseIR
} from '../protocol/embeddings.adapter.js'
import {
  readJsonBody,
  readResponseBody,
  UndiciTransport,
  UpstreamTransportError,
  type UpstreamTransport
} from '../upstream/transport.js'
import { parseSseStream } from '../upstream/sse.js'
import { GatewayError, invalidRequest } from './errors.js'
import { GatewayPolicyEngine } from './policy-engine.js'
import { GatewayRouteResolver } from './route-resolver.js'
import type {
  GatewayHttpRequest,
  GatewayInvocation,
  GatewayNativeResponse,
  GatewayProtocol,
  ResolvedRoute,
  RequestLogDraft
} from './types.js'

export interface GatewayDetailEntry {
  requestId: string
  prompt?: unknown
  response?: unknown
  meta?: Record<string, unknown>
}

export interface GatewayToolHostTool {
  name: string
  qualifiedName: string
  pluginId?: string
  description?: string
}

/** Optional runtime tool registry (plugin host) used by `/v1/tools/:toolId/invoke`. */
export interface GatewayToolHost {
  tools(): GatewayToolHostTool[]
  invokeTool(name: string, args: Record<string, unknown>): Promise<unknown>
}

/** Optional plugin provider adapter host used for special protocols/authentication. */
export interface GatewayProviderAdapterHost {
  resolve(key: string): { pluginId: string; adapterId: string; upstreamProtocol: UpstreamProtocol } | undefined
  prepare(input: {
    protocol: string
    operation: string
    provider: {
      code?: string
      name?: string
      protocol: string
      baseUrl: string
      advanced?: Record<string, unknown>
    }
    credential: { secret: string }
    upstreamProtocol: UpstreamProtocol
    request: { url: string; headers: Record<string, string>; body: Record<string, unknown> }
  }): Promise<{
    url?: string
    headers?: Record<string, string>
    removeHeaders?: string[]
    query?: Record<string, string>
    body?: Record<string, unknown>
  } | null>
}

export interface GatewayServiceOptions {
  snapshotManager: SnapshotManager
  transport?: UpstreamTransport
  telemetry?: RuntimeTelemetry
  policy?: GatewayPolicyEngine
  cipher?: CredentialCipher
  appKeyHasher?: AppKeySecretHasher
  requestLogWriter?: (draft: RequestLogDraft) => unknown
  detailWriter?: (entry: GatewayDetailEntry) => Promise<Record<string, unknown> | null> | Record<string, unknown> | null
  defaultTimeoutMs?: number
  policyOptions?: ConstructorParameters<typeof GatewayPolicyEngine>[0]
  env?: NodeJS.ProcessEnv
  toolHost?: GatewayToolHost
  providerAdapters?: GatewayProviderAdapterHost
}

interface ResolvedCandidate {
  providerModelId: string
  member: Record<string, unknown>
  model: Record<string, unknown>
  provider: Record<string, unknown>
  credential: Record<string, unknown>
  upstreamProtocol: UpstreamProtocol
  adapter?: { key: string; pluginId: string; adapterId: string }
}

class UpstreamHttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string
  ) {
    super(message)
    this.name = 'UpstreamHttpError'
  }
}

interface InvocationContext {
  request: GatewayHttpRequest
  trace: TraceContext
  protocolIn: GatewayProtocol
  requestId: string
  startedAt: Date
  startedPerf: number
  signal: AbortSignal | undefined
  snapshot: ConfigSnapshot
  client: { clientId: string; clientCode: string; appKeyId: string }
  route: ResolvedRoute
  ir: GatewayRequestIR
  requestTimeoutMs: number
  stream: boolean
  modelFamily: string
  quotaRules: ReturnType<typeof GatewayPolicyEngine.rulesOfConfig>['quotaRules']
  rateLimitRules: ReturnType<typeof GatewayPolicyEngine.rulesOfConfig>['rateLimitRules']
  attempts: Array<Record<string, unknown>>
  operation: string
}

function combineSignals(...signals: Array<AbortSignal | undefined>): AbortSignal | undefined {
  const present = signals.filter((signal): signal is AbortSignal => signal !== undefined)
  if (present.length === 0) return undefined
  if (present.length === 1) return present[0]
  return AbortSignal.any(present)
}

function jsonResponse(statusCode: number, payload: unknown, headers: Record<string, string> = {}): GatewayNativeResponse {
  return {
    statusCode,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers
    },
    body: JSON.stringify(payload)
  }
}

function sseNativeResponse(body: Readable, headers: Record<string, string> = {}): GatewayNativeResponse {
  return {
    statusCode: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      ...headers
    },
    body
  }
}

function formatSse(event: SerializedSseEvent): string {
  const lines: string[] = []
  if (event.event !== undefined && event.event !== '') lines.push(`event: ${event.event}`)
  lines.push(`data: ${event.data}`)
  return `${lines.join('\n')}\n\n`
}

function toGatewayError(error: unknown, signal?: AbortSignal): GatewayError {
  if (error instanceof GatewayError) return error
  if (signal?.aborted === true) {
    return new GatewayError({ statusCode: 499, code: 'NMX_REQUEST_CANCELLED', type: 'invalid_request_error', message: 'Request cancelled' })
  }
  if (error && typeof error === 'object') {
    const candidate = error as { name?: string; code?: string; statusCode?: number; retryAfterMs?: number; message?: string }
    if (candidate.name === 'PolicyTimeoutError' || candidate.name === 'QueueTimeoutError' || candidate.code === 'NMX_TIMEOUT') {
      return new GatewayError({ statusCode: 504, code: 'NMX_TIMEOUT', type: 'timeout_error', message: 'Gateway request timed out' })
    }
    if (candidate.name === 'QueueFullError') {
      return new GatewayError({ statusCode: 429, code: 'NMX_QUEUE_FULL', type: 'rate_limit_error', message: 'Gateway concurrency queue is full', retryAfterMs: 1000 })
    }
    if (candidate.name === 'CircuitOpenError' || candidate.code === 'NMX_NO_AVAILABLE_MEMBER') {
      return new GatewayError({ statusCode: 503, code: 'NMX_NO_AVAILABLE_MEMBER', type: 'server_error', message: 'No available route member' })
    }
    if (candidate.code === 'NMX_RATE_LIMITED') {
      return new GatewayError({ statusCode: 429, code: 'NMX_RATE_LIMITED', type: 'rate_limit_error', message: candidate.message ?? 'Rate limit exceeded', retryAfterMs: candidate.retryAfterMs ?? 1000 })
    }
    if (candidate.code === 'NMX_QUOTA_EXCEEDED') {
      return new GatewayError({ statusCode: 429, code: 'NMX_QUOTA_EXCEEDED', type: 'rate_limit_error', message: 'Quota exceeded' })
    }
    if (candidate.name === 'UpstreamHttpError' && typeof candidate.statusCode === 'number') {
      if (candidate.statusCode === 429) {
        return new GatewayError({ statusCode: 429, code: 'NMX_UPSTREAM_RATE_LIMITED', type: 'rate_limit_error', message: 'Upstream rate limited', retryAfterMs: 1000 })
      }
      return new GatewayError({ statusCode: 502, code: 'NMX_UPSTREAM_ERROR', type: 'upstream_error', message: `Upstream request failed (HTTP ${candidate.statusCode})` })
    }
    if (candidate.name === 'AbortError' || candidate.code === 'ABORT_ERR') {
      return new GatewayError({ statusCode: 499, code: 'NMX_REQUEST_CANCELLED', type: 'invalid_request_error', message: 'Request cancelled' })
    }
    if (candidate.code === 'UND_ERR_HEADERS_TIMEOUT' || candidate.code === 'UND_ERR_BODY_TIMEOUT') {
      return new GatewayError({ statusCode: 504, code: 'NMX_TIMEOUT', type: 'timeout_error', message: 'Upstream request timed out' })
    }
    if (
      typeof candidate.code === 'string' &&
      ['ECONNRESET', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ETIMEDOUT', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT'].includes(candidate.code)
    ) {
      return new GatewayError({ statusCode: 502, code: 'NMX_UPSTREAM_ERROR', type: 'upstream_error', message: 'Upstream request failed' })
    }
    if (candidate.name === 'SocketError' || candidate.name === 'ConnectTimeoutError' || candidate.name === 'HeadersTimeoutError' || candidate.name === 'BodyTimeoutError') {
      return new GatewayError({ statusCode: 502, code: 'NMX_UPSTREAM_ERROR', type: 'upstream_error', message: 'Upstream request failed' })
    }
    if (error instanceof UpstreamTransportError) {
      return new GatewayError({ statusCode: 502, code: 'NMX_UPSTREAM_ERROR', type: 'upstream_error', message: 'Upstream request failed' })
    }
  }
  return new GatewayError({ statusCode: 500, code: 'NMX_INTERNAL', type: 'server_error', message: 'Internal gateway error' })
}

/** Core `/v1` gateway pipeline: AppKey auth, route resolution, policies, upstream adapters, logging. */
export class GatewayService {
  private readonly snapshotManager: SnapshotManager
  private readonly transport: UpstreamTransport
  private readonly ownsTransport: boolean
  readonly telemetry: RuntimeTelemetry
  readonly policy: GatewayPolicyEngine
  private readonly appKeyAuth: AppKeyAuthenticator
  private readonly explicitCipher?: CredentialCipher
  private cipherInstance?: CredentialCipher
  private readonly env?: NodeJS.ProcessEnv
  private readonly requestLogWriter?: (draft: RequestLogDraft) => unknown
  private readonly detailWriter?: (entry: GatewayDetailEntry) => Promise<Record<string, unknown> | null> | Record<string, unknown> | null
  private readonly defaultTimeoutMs: number
  private readonly resolver = new GatewayRouteResolver()
  private readonly toolHost?: GatewayToolHost
  private readonly providerAdapters?: GatewayProviderAdapterHost
  private readonly now: () => Date

  constructor(options: GatewayServiceOptions) {
    this.snapshotManager = options.snapshotManager
    this.env = options.env
    this.transport = options.transport ?? new UndiciTransport()
    this.ownsTransport = options.transport === undefined
    this.telemetry = options.telemetry ?? new RuntimeTelemetry()
    this.policy = options.policy ?? new GatewayPolicyEngine({ telemetry: this.telemetry, ...(options.policyOptions ?? {}) })
    this.explicitCipher = options.cipher
    const hasher = options.appKeyHasher ?? appKeyHasherFromEnv(options.env)
    this.appKeyAuth = new AppKeyAuthenticator(hasher)
    this.requestLogWriter = options.requestLogWriter
    this.detailWriter = options.detailWriter
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 30_000
    this.toolHost = options.toolHost
    this.providerAdapters = options.providerAdapters
    this.now = () => new Date()
  }

  async dispose(): Promise<void> {
    if (this.ownsTransport && this.transport.close !== undefined) await this.transport.close().catch(() => undefined)
  }

  async handleChat(invocation: GatewayInvocation): Promise<GatewayNativeResponse> {
    return this.invoke('openai-chat', invocation)
  }

  async handleResponses(invocation: GatewayInvocation): Promise<GatewayNativeResponse> {
    return this.invoke('openai-responses', invocation)
  }

  async handleAnthropic(invocation: GatewayInvocation): Promise<GatewayNativeResponse> {
    return this.invoke('anthropic-messages', invocation)
  }

  async handleEmbeddings(invocation: GatewayInvocation): Promise<GatewayNativeResponse> {
    const startedAt = this.now()
    const startedPerf = performance.now()
    const requestId = invocation.requestId || randomUUID()
    const trace = resolveTraceContext(invocation.headers)
    const request: GatewayHttpRequest = {
      method: 'POST',
      path: invocation.requestPath ?? '/v1/embeddings',
      headers: invocation.headers,
      body: invocation.body,
      requestId,
      ...(invocation.signal !== undefined ? { signal: invocation.signal } : {})
    }
    let snapshot: ConfigSnapshot | undefined
    let client: { clientId: string; clientCode: string; appKeyId: string } | undefined
    let route: ResolvedRoute | undefined
    let embeddingIr: EmbeddingsRequestIR | undefined
    let shim: GatewayRequestIR | undefined
    const attempts: Array<Record<string, unknown>> = []
    try {
      snapshot = await this.loadSnapshot()
      client = this.authenticate(invocation, snapshot)
      this.assertProtocolAllowed(snapshot, client.clientId, 'openai-embeddings')
      embeddingIr = parseEmbeddingsInbound(invocation.body)
      shim = {
        protocolIn: 'openai-embeddings',
        model: embeddingIr.model,
        stream: false,
        system: [],
        messages: [],
        parameters: {},
        raw: embeddingIr.raw
      }
      route = this.resolver.resolve(snapshot, { ...client, snapshot }, embeddingIr.model)
      const rules = GatewayPolicyEngine.rulesOfConfig(snapshot, client.clientId)
      const modelFamily = String(
        (snapshot.providerModels[String((route.members[0] as Record<string, unknown> | undefined)?.providerModelId ?? '')] as Record<string, unknown> | undefined)?.modelFamily ?? embeddingIr.model
      )
      const rateDecision = await this.policy.checkRateLimit({
        clientId: client.clientId,
        routeId: route.routeId,
        modelFamily,
        rules: rules.rateLimitRules
      })
      if (!rateDecision.allowed) {
        throw new GatewayError({
          statusCode: 429,
          code: 'NMX_RATE_LIMITED',
          type: 'rate_limit_error',
          message: rateLimitMessage(rateDecision.ruleName),
          retryAfterMs: rateDecision.retryAfterMs ?? 1000
        })
      }
      const quotaDecision = await this.policy.checkQuota(client.clientId, rules.quotaRules, startedAt)
      if (!quotaDecision.allowed) {
        throw new GatewayError({
          statusCode: 429,
          code: 'NMX_QUOTA_EXCEEDED',
          type: 'rate_limit_error',
          message: quotaDecision.ruleName ? `Quota exceeded: ${quotaDecision.ruleName}` : 'Quota exceeded'
        })
      }
      const timeoutRaw = snapshot.serviceSettings.requestTimeoutMs
      const requestTimeoutMs =
        typeof timeoutRaw === 'number' && Number.isFinite(timeoutRaw) && timeoutRaw > 0
          ? timeoutRaw
          : this.defaultTimeoutMs
      const ctx: InvocationContext = {
        request,
        trace,
        protocolIn: 'openai-embeddings',
        requestId,
        startedAt,
        startedPerf,
        signal: invocation.signal,
        snapshot,
        client,
        route,
        ir: shim,
        requestTimeoutMs,
        stream: false,
        modelFamily,
        quotaRules: rules.quotaRules,
        rateLimitRules: rules.rateLimitRules,
        attempts,
        operation: 'embeddings'
      }
      return await this.policy.runQueued(
        `client:${client.clientId}`,
        (queueSignal) => {
          const signal = combineSignals(ctx.signal, queueSignal)
          ctx.signal = signal
          return this.executeEmbeddings(ctx, embeddingIr!)
        },
        {
          ...(ctx.signal !== undefined ? { signal: ctx.signal } : {}),
          timeoutMs: requestTimeoutMs * 2
        }
      )
    } catch (error) {
      const gw = toGatewayError(error, invocation.signal)
      await this.recordFailure({
        requestId,
        protocolIn: 'openai-embeddings',
        startedAt,
        startedPerf,
        client,
        route,
        ir: shim,
        snapshot,
        attempts,
        traceId: trace.traceId,
        stream: false,
        error: gw,
        operation: 'embeddings'
      })
      return this.errorResponse(gw, requestId)
    }
  }

  async handleToolInvoke(invocation: GatewayInvocation, toolId: string): Promise<GatewayNativeResponse> {
    const startedAt = this.now()
    const startedPerf = performance.now()
    const requestId = invocation.requestId || randomUUID()
    const trace = resolveTraceContext(invocation.headers)
    let snapshot: ConfigSnapshot | undefined
    let client: { clientId: string; clientCode: string; appKeyId: string } | undefined
    try {
      snapshot = await this.loadSnapshot()
      client = this.authenticate(invocation, snapshot)
      const rawBody = invocation.body
      if (rawBody !== undefined && rawBody !== null && (typeof rawBody !== 'object' || Array.isArray(rawBody))) {
        throw invalidRequest('request body must be a JSON object')
      }
      const body = (rawBody ?? {}) as Record<string, unknown>
      const rawArgs = body.args !== undefined ? body.args : body
      if (rawArgs === null || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
        throw invalidRequest('tool args must be an object', 'args')
      }
      const args = rawArgs as Record<string, unknown>
      const descriptors = this.toolHost?.tools() ?? []
      const tool =
        descriptors.find((item) => item.qualifiedName === toolId) ??
        descriptors.find((item) => item.name === toolId)
      if (this.toolHost === undefined || tool === undefined) {
        throw new GatewayError({
          statusCode: 404,
          code: 'NMX_TOOL_NOT_FOUND',
          type: 'invalid_request_error',
          message: `Tool not found: ${toolId}`
        })
      }
      const clientEntry = snapshot.clients[client.clientId] as Record<string, unknown> | undefined
      const clientConfig = (clientEntry?.config ?? {}) as Record<string, unknown>
      if (!toolAllowed(clientConfig, toolId, tool)) {
        throw new GatewayError({
          statusCode: 403,
          code: 'NMX_TOOL_FORBIDDEN',
          type: 'permission_error',
          message: `Tool ${toolId} is not authorized for this client`
        })
      }
      let result: unknown
      try {
        result = await this.toolHost.invokeTool(toolId, args)
      } catch (error) {
        throw toolInvocationError(error)
      }
      const completedAt = this.now()
      this.writeLog({
        requestId,
        traceId: trace.traceId,
        status: 'SUCCESS',
        source: 'PLUGIN',
        clientId: client.clientId,
        appKeyId: client.appKeyId,
        routeId: null,
        routeCode: null,
        providerModelId: null,
        modelFamily: null,
        providerId: null,
        protocolIn: 'tool',
        protocolOut: null,
        operation: 'tools.invoke',
        stream: false,
        httpStatus: 200,
        errorCode: null,
        errorType: null,
        latencyMs: Math.round(performance.now() - startedPerf),
        ttftMs: null,
        attempts: 1,
        failover: false,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        cost: null,
        billed: null,
        currency: null,
        priced: false,
        requestedAt: startedAt,
        completedAt,
        subjectJson: { clientCode: client.clientCode, toolId: tool.qualifiedName },
        usageJson: null,
        costJson: null,
        traceJson: { decision: { strategy: 'TOOL', ruleName: 'tool.invoke', ruleSummary: tool.qualifiedName } },
        metaJson: null,
        detailRefJson: null
      })
      return jsonResponse(
        200,
        { object: 'tool.invocation', tool: tool.qualifiedName, result },
        { 'x-request-id': requestId, 'x-nexmux-tool': tool.qualifiedName }
      )
    } catch (error) {
      const mapped = toToolGatewayError(error, invocation.signal)
      if (client !== undefined) {
        this.writeLog({
          requestId,
          traceId: trace.traceId,
          status: mapped.code === 'NMX_REQUEST_CANCELLED' ? 'CANCELLED' : 'ERROR',
          source: 'PLUGIN',
          clientId: client.clientId,
          appKeyId: client.appKeyId,
          routeId: null,
          routeCode: null,
          providerModelId: null,
          modelFamily: null,
          providerId: null,
          protocolIn: 'tool',
          protocolOut: null,
          operation: 'tools.invoke',
          stream: false,
          httpStatus: mapped.statusCode,
          errorCode: mapped.code,
          errorType: mapped.type,
          latencyMs: Math.round(performance.now() - startedPerf),
          ttftMs: null,
          attempts: 1,
          failover: false,
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          cost: null,
          billed: null,
          currency: null,
          priced: false,
          requestedAt: startedAt,
          completedAt: this.now(),
          subjectJson: { clientCode: client.clientCode, toolId },
          usageJson: null,
          costJson: null,
          traceJson: { attempts: [] },
          metaJson: { errorMessage: mapped.message },
          detailRefJson: null
        })
      }
      return this.errorResponse(mapped, requestId)
    }
  }

  private async executeEmbeddings(ctx: InvocationContext, ir: EmbeddingsRequestIR): Promise<GatewayNativeResponse> {
    const candidates = this.resolveCandidates(ctx.snapshot, ctx.route)
    if (candidates.length === 0) {
      throw new GatewayError({ statusCode: 503, code: 'NMX_NO_AVAILABLE_MEMBER', type: 'server_error', message: 'No available route member' })
    }
    let lastError: unknown
    for (const candidate of candidates) {
      if (signalIsAborted(ctx.signal)) break
      const attemptStart = performance.now()
      try {
        const target = this.buildTargetSnapshot(ctx.snapshot, candidate)
        const upstream = await this.prepareUpstream(
          ctx,
          candidate,
          target,
          buildEmbeddingsUpstream(candidate.upstreamProtocol, ir, target),
          'embeddings'
        )
        const response = await this.runCandidateAttempt(ctx, candidate, (signal) =>
          this.transport
            .send({
              url: upstream.url,
              method: 'POST',
              headers: upstream.headers,
              body: JSON.stringify(upstream.body),
              ...(signal !== undefined ? { signal } : {}),
              requestTimeoutMs: ctx.requestTimeoutMs
            })
            .then(async (res) => {
              if (res.statusCode >= 400) {
                await readResponseBody(res.body as unknown as AsyncIterable<Uint8Array>).catch(() => Buffer.alloc(0))
                throw new UpstreamHttpError(res.statusCode, `Upstream returned HTTP ${res.statusCode}`)
              }
              return res
            })
        )
        const json = await readJsonBody(response.body as unknown as AsyncIterable<Uint8Array>)
        const parsed = parseEmbeddingsResponse(candidate.upstreamProtocol, json, ir)
        const usage =
          parsed.usage.totalTokens > 0
            ? parsed.usage
            : {
                inputTokens: Math.max(1, ir.inputs.reduce((sum, text) => sum + estimateTokens(text), 0)),
                outputTokens: 0,
                totalTokens: 0
              }
        if (usage.totalTokens === 0) usage.totalTokens = usage.inputTokens
        const completedAt = this.now()
        const billing = billingCalculate({
          snapshot: ctx.snapshot,
          route: { config: ctx.route.config },
          providerModelId: candidate.providerModelId,
          usage,
          at: completedAt,
          clientId: ctx.client.clientId
        })
        ctx.attempts.push(attemptRecord(candidate, 'success', response.statusCode, performance.now() - attemptStart, undefined))
        const serialized = serializeEmbeddingsResponse(parsed, ir.model)
        const detailRef = await this.writeDetail(ctx, {
          prompt: ir.raw,
          response: { count: parsed.vectors.length, dimensions: parsed.vectors[0]?.length ?? 0 },
          meta: { stream: false, operation: 'embeddings' }
        })
        await this.finalizeSuccess(ctx, candidate, {
          usage,
          billing,
          completedAt,
          httpStatus: 200,
          ttftMs: null,
          outcome: 'success',
          detailRef
        })
        return jsonResponse(200, serialized, {
          'x-request-id': ctx.requestId,
          'x-nexmux-route': ctx.route.code,
          'x-nexmux-model': ctx.ir.model
        })
      } catch (error) {
        lastError = error
        const mapped = toGatewayError(error, ctx.signal)
        ctx.attempts.push(attemptRecord(candidate, 'error', upstreamStatusOf(error, mapped), performance.now() - attemptStart, mapped.code))
        if (signalIsAborted(ctx.signal)) break
        if (mapped.statusCode === 400) throw error
      }
    }
    if (signalIsAborted(ctx.signal)) {
      throw new GatewayError({ statusCode: 499, code: 'NMX_REQUEST_CANCELLED', type: 'invalid_request_error', message: 'Request cancelled' })
    }
    throw lastError ?? new GatewayError({ statusCode: 503, code: 'NMX_NO_AVAILABLE_MEMBER', type: 'server_error', message: 'No available route member' })
  }

  async handleModels(invocation: GatewayInvocation): Promise<GatewayNativeResponse> {
    const headers: Record<string, string> = { 'x-request-id': invocation.requestId }
    try {
      const snapshot = await this.loadSnapshot()
      const client = this.authenticate(invocation, snapshot)
      const items = this.resolver.listModels(snapshot, { ...client, snapshot })
      return jsonResponse(
        200,
        {
          object: 'list',
          data: items.map((item) => ({ ...item, created: Math.floor(this.now().getTime() / 1000) }))
        },
        headers
      )
    } catch (error) {
      const gw = toGatewayError(error, invocation.signal)
      return this.errorResponse(gw, invocation.requestId)
    }
  }

  private async invoke(protocolIn: GatewayProtocol, invocation: GatewayInvocation): Promise<GatewayNativeResponse> {
    const startedAt = this.now()
    const startedPerf = performance.now()
    const requestId = invocation.requestId || randomUUID()
    const trace = resolveTraceContext(invocation.headers)
    const request: GatewayHttpRequest = {
      method: 'POST',
      path: invocation.requestPath ?? '/v1/chat/completions',
      headers: invocation.headers,
      body: invocation.body,
      requestId,
      ...(invocation.signal !== undefined ? { signal: invocation.signal } : {})
    }
    let snapshot: ConfigSnapshot | undefined
    let client: { clientId: string; clientCode: string; appKeyId: string } | undefined
    let route: ResolvedRoute | undefined
    let ir: GatewayRequestIR | undefined
    let candidate: ResolvedCandidate | undefined
    const attempts: Array<Record<string, unknown>> = []
    try {
      snapshot = await this.loadSnapshot()
      client = this.authenticate(invocation, snapshot)
      this.assertProtocolAllowed(snapshot, client.clientId, protocolIn)
      ir = parseInbound(protocolIn, invocation.body)
      route = this.resolver.resolve(snapshot, { ...client, snapshot }, ir.model)
      const rules = GatewayPolicyEngine.rulesOfConfig(snapshot, client.clientId)
      const modelFamily = String(
        (snapshot.providerModels[String((route.members[0] as Record<string, unknown> | undefined)?.providerModelId ?? '')] as Record<string, unknown> | undefined)?.modelFamily ?? ir.model
      )
      const rateDecision = await this.policy.checkRateLimit({
        clientId: client.clientId,
        routeId: route.routeId,
        modelFamily,
        rules: rules.rateLimitRules
      })
      if (!rateDecision.allowed) {
        throw new GatewayError({
          statusCode: 429,
          code: 'NMX_RATE_LIMITED',
          type: 'rate_limit_error',
          message: rateLimitMessage(rateDecision.ruleName),
          retryAfterMs: rateDecision.retryAfterMs ?? 1000
        })
      }
      const quotaDecision = await this.policy.checkQuota(client.clientId, rules.quotaRules, startedAt)
      if (!quotaDecision.allowed) {
        throw new GatewayError({
          statusCode: 429,
          code: 'NMX_QUOTA_EXCEEDED',
          type: 'rate_limit_error',
          message: quotaDecision.ruleName ? `Quota exceeded: ${quotaDecision.ruleName}` : 'Quota exceeded'
        })
      }
      const timeoutRaw = snapshot.serviceSettings.requestTimeoutMs
      const requestTimeoutMs =
        typeof timeoutRaw === 'number' && Number.isFinite(timeoutRaw) && timeoutRaw > 0
          ? timeoutRaw
          : this.defaultTimeoutMs
      const ctx: InvocationContext = {
        request,
        trace,
        protocolIn,
        requestId,
        startedAt,
        startedPerf,
        signal: invocation.signal,
        snapshot,
        client,
        route,
        ir,
        requestTimeoutMs,
        stream: ir.stream,
        modelFamily,
        quotaRules: rules.quotaRules,
        rateLimitRules: rules.rateLimitRules,
        attempts,
        operation: operationOf(protocolIn)
      }
      return await this.policy.runQueued(
        `client:${client.clientId}`,
        (queueSignal) => {
          const signal = combineSignals(ctx.signal, queueSignal)
          ctx.signal = signal
          return this.execute(ctx)
        },
        {
          ...(ctx.signal !== undefined ? { signal: ctx.signal } : {}),
          timeoutMs: requestTimeoutMs * 2
        }
      )
    } catch (error) {
      const gw = toGatewayError(error, invocation.signal)
      await this.recordFailure({
        requestId,
        protocolIn,
        startedAt,
        startedPerf,
        client,
        route,
        ir,
        candidate,
        snapshot,
        attempts,
        traceId: trace.traceId,
        stream: ir?.stream ?? false,
        error: gw,
        operation: operationOf(protocolIn)
      })
      return this.errorResponse(gw, requestId)
    }
  }

  private async execute(ctx: InvocationContext): Promise<GatewayNativeResponse> {
    const candidates = this.resolveCandidates(ctx.snapshot, ctx.route)
    if (candidates.length === 0) {
      throw new GatewayError({
        statusCode: 503,
        code: 'NMX_NO_AVAILABLE_MEMBER',
        type: 'server_error',
        message: 'No available route member'
      })
    }
    let lastError: unknown
    for (const candidate of candidates) {
      if (signalIsAborted(ctx.signal)) break
      try {
        if (ctx.stream) {
          const opened = await this.openStream(ctx, candidate)
          const readable = Readable.from(this.streamIterable(ctx, candidate, opened))
          return sseNativeResponse(readable, {
            'x-request-id': ctx.requestId,
            'x-nexmux-route': ctx.route.code,
            'x-nexmux-model': ctx.ir.model
          })
        }
        const completed = await this.completeJson(ctx, candidate)
        return jsonResponse(200, completed.serialized, {
          'x-request-id': ctx.requestId,
          'x-nexmux-route': ctx.route.code,
          'x-nexmux-model': ctx.ir.model
        })
      } catch (error) {
        lastError = error
        if (signalIsAborted(ctx.signal)) break
        if (error instanceof GatewayError && error.statusCode === 400) throw error
        // try the next candidate (failover)
      }
    }
    if (signalIsAborted(ctx.signal)) {
      throw new GatewayError({ statusCode: 499, code: 'NMX_REQUEST_CANCELLED', type: 'invalid_request_error', message: 'Request cancelled' })
    }
    throw lastError ?? new GatewayError({ statusCode: 503, code: 'NMX_NO_AVAILABLE_MEMBER', type: 'server_error', message: 'No available route member' })
  }

  private async loadSnapshot(): Promise<ConfigSnapshot> {
    try {
      return await this.snapshotManager.get()
    } catch {
      throw new GatewayError({
        statusCode: 503,
        code: 'NMX_SNAPSHOT_UNAVAILABLE',
        type: 'server_error',
        message: 'Gateway configuration snapshot is unavailable'
      })
    }
  }

  private authenticate(invocation: GatewayInvocation, snapshot: ConfigSnapshot): { clientId: string; clientCode: string; appKeyId: string } {
    const request: GatewayHttpRequest = {
      method: 'POST',
      path: invocation.requestPath ?? '/v1/chat/completions',
      headers: invocation.headers,
      body: invocation.body,
      requestId: invocation.requestId,
      ...(invocation.signal !== undefined ? { signal: invocation.signal } : {})
    }
    const authenticated = this.appKeyAuth.authenticate(request, snapshot, this.now())
    if (invocation.expectedClientCode !== undefined && invocation.expectedClientCode !== authenticated.clientCode) {
      throw new GatewayError({
        statusCode: 403,
        code: 'NMX_CLIENT_MISMATCH',
        type: 'permission_error',
        message: 'API key does not belong to this gateway'
      })
    }
    return { clientId: authenticated.clientId, clientCode: authenticated.clientCode, appKeyId: authenticated.appKeyId }
  }

  private assertProtocolAllowed(snapshot: ConfigSnapshot, clientId: string, protocol: GatewayProtocol): void {
    const clientEntry = snapshot.clients[clientId] as Record<string, unknown> | undefined
    const protocols = clientEntry?.externalProtocols
    if (!Array.isArray(protocols) || protocols.length === 0) return
    if (protocols.includes(protocol)) return
    throw new GatewayError({
      statusCode: 403,
      code: 'NMX_PROTOCOL_FORBIDDEN',
      type: 'permission_error',
      message: `Protocol ${protocol} is not enabled for this gateway`
    })
  }

  private cipher(): CredentialCipher {
    if (this.cipherInstance !== undefined) return this.cipherInstance
    this.cipherInstance = this.explicitCipher ?? credentialCipherFromEnv(this.env)
    return this.cipherInstance
  }

  private resolveCandidates(snapshot: ConfigSnapshot, route: ResolvedRoute): ResolvedCandidate[] {
    const indexed = route.members.map((member, index) => ({ member, index }))
    indexed.sort((left, right) => {
      const leftOrder = Number(left.member.order ?? left.index)
      const rightOrder = Number(right.member.order ?? right.index)
      if (Number.isFinite(leftOrder) && Number.isFinite(rightOrder) && leftOrder !== rightOrder) return leftOrder - rightOrder
      const leftPriority = Number(left.member.priority ?? left.index)
      const rightPriority = Number(right.member.priority ?? right.index)
      if (Number.isFinite(leftPriority) && Number.isFinite(rightPriority) && leftPriority !== rightPriority) return leftPriority - rightPriority
      return left.index - right.index
    })
    const result: ResolvedCandidate[] = []
    for (const { member } of indexed) {
      if (member.status === 'DISABLED' || member.enabled === false) continue
      const providerModelId = typeof member.providerModelId === 'string' ? member.providerModelId : ''
      if (providerModelId === '') continue
      const model = snapshot.providerModels[providerModelId] as Record<string, unknown> | undefined
      if (!model || model.enabled === false) continue
      const providerId = String(model.providerId ?? '')
      const provider = snapshot.providers[providerId] as Record<string, unknown> | undefined
      if (!provider || provider.status !== 'ENABLED') continue
      const credential = this.pickCredential(snapshot, providerId)
      if (!credential) continue
      const protocol = typeof provider.protocol === 'string' ? provider.protocol : ''
      const advanced =
        provider.advanced !== null && typeof provider.advanced === 'object' && !Array.isArray(provider.advanced)
          ? (provider.advanced as Record<string, unknown>)
          : undefined
      const declaredAdapterId =
        typeof advanced?.adapterId === 'string' && advanced.adapterId.trim() !== '' ? advanced.adapterId.trim() : undefined
      const adapterKey = declaredAdapterId ?? protocol
      const resolution = this.providerAdapters?.resolve(adapterKey)
      let upstreamProtocol: UpstreamProtocol
      let adapter: ResolvedCandidate['adapter']
      if (resolution !== undefined) {
        upstreamProtocol = resolution.upstreamProtocol
        adapter = { key: adapterKey, pluginId: resolution.pluginId, adapterId: resolution.adapterId }
      } else {
        // A provider explicitly bound to a plugin adapter must not silently fall back to a built-in protocol.
        if (declaredAdapterId !== undefined && !isBuiltinUpstreamProtocol(declaredAdapterId)) continue
        try {
          upstreamProtocol = normalizeUpstreamProtocol(protocol)
        } catch {
          continue
        }
      }
      result.push({
        providerModelId,
        member,
        model,
        provider,
        credential,
        upstreamProtocol,
        ...(adapter !== undefined ? { adapter } : {})
      })
    }
    return result
  }

  private pickCredential(snapshot: ConfigSnapshot, providerId: string): Record<string, unknown> | undefined {
    const rows: Array<Record<string, unknown>> = []
    for (const raw of Object.values(snapshot.credentials)) {
      const credential = raw as Record<string, unknown>
      if (credential.providerId !== providerId) continue
      if (credential.status !== 'ENABLED') continue
      rows.push(credential)
    }
    rows.sort((left, right) => {
      const leftPriority = typeof left.priority === 'number' ? left.priority : Number.MAX_SAFE_INTEGER
      const rightPriority = typeof right.priority === 'number' ? right.priority : Number.MAX_SAFE_INTEGER
      if (leftPriority !== rightPriority) return leftPriority - rightPriority
      const leftWeight = typeof left.weight === 'number' ? left.weight : 0
      const rightWeight = typeof right.weight === 'number' ? right.weight : 0
      return rightWeight - leftWeight
    })
    return rows[0]
  }

  private buildTargetSnapshot(snapshot: ConfigSnapshot, candidate: ResolvedCandidate) {
    const envelope = candidate.credential.secretEnvelope
    if (typeof envelope !== 'string' || envelope === '') {
      throw new GatewayError({ statusCode: 502, code: 'NMX_UPSTREAM_CONFIG', type: 'upstream_error', message: 'Provider credential is missing' })
    }
    let apiKey: string
    try {
      apiKey = this.cipher().decrypt(envelope)
    } catch {
      throw new GatewayError({ statusCode: 502, code: 'NMX_UPSTREAM_CONFIG', type: 'upstream_error', message: 'Provider credential cannot be decrypted' })
    }
    const baseUrl = typeof candidate.provider.baseUrl === 'string' ? candidate.provider.baseUrl : ''
    if (baseUrl === '') {
      throw new GatewayError({ statusCode: 502, code: 'NMX_UPSTREAM_CONFIG', type: 'upstream_error', message: 'Provider baseUrl is missing' })
    }
    try {
      assertSafeOutboundUrl(baseUrl, { allowPrivate: privateOutboundAllowed(this.env) })
    } catch {
      throw new GatewayError({ statusCode: 502, code: 'NMX_UPSTREAM_CONFIG', type: 'upstream_error', message: 'Provider baseUrl is blocked by outbound URL policy' })
    }
    const advanced = (candidate.provider.advanced ?? {}) as Record<string, unknown>
    const headers: Record<string, string> = {}
    if (advanced.headers && typeof advanced.headers === 'object' && !Array.isArray(advanced.headers)) {
      for (const [key, value] of Object.entries(advanced.headers as Record<string, unknown>)) {
        if (typeof value === 'string') headers[key] = value
      }
    }
    return {
      baseUrl,
      upstreamModelId: String(candidate.model.upstreamModelId ?? ''),
      secret: apiKey,
      headers
    }
  }

  private async prepareUpstream(
    ctx: InvocationContext,
    candidate: ResolvedCandidate,
    target: { baseUrl: string; upstreamModelId: string; secret: string; headers?: Record<string, string> },
    built: { url: string; body: Record<string, unknown>; headers: Record<string, string> },
    operation: string
  ): Promise<{ url: string; body: Record<string, unknown>; headers: Record<string, string> }> {
    if (candidate.adapter === undefined || this.providerAdapters === undefined) {
      return { ...built, headers: { ...built.headers, traceparent: childTraceparent(ctx.trace) } }
    }
    const advanced =
      candidate.provider.advanced !== null &&
      typeof candidate.provider.advanced === 'object' &&
      !Array.isArray(candidate.provider.advanced)
        ? (candidate.provider.advanced as Record<string, unknown>)
        : undefined
    let patch: Awaited<ReturnType<GatewayProviderAdapterHost['prepare']>>
    try {
      patch = await this.providerAdapters.prepare({
        protocol: candidate.adapter.key,
        operation,
        provider: {
          ...(typeof candidate.provider.code === 'string' ? { code: candidate.provider.code } : {}),
          ...(typeof candidate.provider.name === 'string' ? { name: candidate.provider.name } : {}),
          protocol: String(candidate.provider.protocol ?? candidate.adapter.key),
          baseUrl: typeof candidate.provider.baseUrl === 'string' ? candidate.provider.baseUrl : '',
          ...(advanced !== undefined ? { advanced } : {})
        },
        credential: { secret: target.secret },
        upstreamProtocol: candidate.upstreamProtocol,
        request: { url: built.url, headers: { ...built.headers }, body: built.body }
      })
    } catch {
      throw new GatewayError({
        statusCode: 502,
        code: 'NMX_UPSTREAM_ADAPTER',
        type: 'upstream_error',
        message: 'Provider adapter failed'
      })
    }
    if (patch === null) {
      throw new GatewayError({
        statusCode: 503,
        code: 'NMX_UPSTREAM_ADAPTER_UNAVAILABLE',
        type: 'server_error',
        message: 'Provider adapter is unavailable'
      })
    }
    const url = typeof patch.url === 'string' && patch.url !== '' ? patch.url : built.url
    if (!/^https?:\/\//i.test(url)) {
      throw new GatewayError({ statusCode: 502, code: 'NMX_UPSTREAM_ADAPTER', type: 'upstream_error', message: 'Provider adapter returned an invalid url' })
    }
    let finalUrl = url
    if (patch.query !== undefined && Object.keys(patch.query).length > 0) {
      const parsed = new URL(url)
      for (const [key, value] of Object.entries(patch.query)) parsed.searchParams.set(key, value)
      finalUrl = parsed.toString()
    }
    const headers: Record<string, string> = { ...built.headers }
    if (Array.isArray(patch.removeHeaders)) {
      const removed = new Set(patch.removeHeaders.map((name) => name.toLowerCase()))
      for (const key of Object.keys(headers)) {
        if (removed.has(key.toLowerCase())) delete headers[key]
      }
    }
    for (const [key, value] of Object.entries(patch.headers ?? {})) headers[key] = value
    headers.traceparent = childTraceparent(ctx.trace)
    const body =
      patch.body !== undefined && typeof patch.body === 'object' && !Array.isArray(patch.body)
        ? { ...built.body, ...patch.body }
        : built.body
    return { url: finalUrl, body, headers }
  }

  private runCandidateAttempt<T>(
    ctx: InvocationContext,
    candidate: ResolvedCandidate,
    fn: (signal: AbortSignal | undefined) => Promise<T>
  ): Promise<T> {
    return this.policy.withRetry(
      () =>
        this.policy.withTimeout(
          (timeoutSignal) =>
            this.policy.withBreaker(
              candidate.providerModelId,
              (breakerSignal) => fn(combineSignals(ctx.signal, timeoutSignal, breakerSignal)),
              ctx.signal
            ),
          ctx.requestTimeoutMs,
          ctx.signal
        ),
      ctx.signal
    )
  }

  private async sendUpstream(
    ctx: InvocationContext,
    candidate: ResolvedCandidate,
    upstream: { url: string; body: Record<string, unknown>; headers: Record<string, string> }
  ): Promise<{ statusCode: number; headers: Record<string, string | string[] | undefined>; body: AsyncIterable<Uint8Array> }> {
    const response = await this.transport.send({
      url: upstream.url,
      method: 'POST',
      headers: upstream.headers,
      body: JSON.stringify(upstream.body),
      ...(ctx.signal !== undefined ? { signal: ctx.signal } : {}),
      requestTimeoutMs: ctx.requestTimeoutMs
    })
    if (response.statusCode >= 400) {
      await readResponseBody(response.body as unknown as AsyncIterable<Uint8Array>).catch(() => Buffer.alloc(0))
      throw new UpstreamHttpError(response.statusCode, `Upstream returned HTTP ${response.statusCode}`)
    }
    return {
      statusCode: response.statusCode,
      headers: response.headers,
      body: response.body as unknown as AsyncIterable<Uint8Array>
    }
  }

  private async completeJson(ctx: InvocationContext, candidate: ResolvedCandidate): Promise<{ serialized: Record<string, unknown> }> {
    const attemptStart = performance.now()
    try {
      const target = this.buildTargetSnapshot(ctx.snapshot, candidate)
      const upstream = await this.prepareUpstream(
        ctx,
        candidate,
        target,
        buildUpstream(candidate.upstreamProtocol, ctx.ir, target),
        ctx.operation
      )
      const response = await this.runCandidateAttempt(ctx, candidate, (signal) =>
        this.transport.send({
          url: upstream.url,
          method: 'POST',
          headers: upstream.headers,
          body: JSON.stringify(upstream.body),
          ...(signal !== undefined ? { signal } : {}),
          requestTimeoutMs: ctx.requestTimeoutMs
        }).then(async (res) => {
          if (res.statusCode >= 400) {
            await readResponseBody(res.body as unknown as AsyncIterable<Uint8Array>).catch(() => Buffer.alloc(0))
            throw new UpstreamHttpError(res.statusCode, `Upstream returned HTTP ${res.statusCode}`)
          }
          return res
        })
      )
      const json = await readJsonBody(response.body as unknown as AsyncIterable<Uint8Array>)
      const responseIR: GatewayResponseIR = parseUpstreamResponse(candidate.upstreamProtocol, json, ctx.ir)
      const usage = ensureUsage(responseIR.usage, ctx.ir, responseIR.text)
      responseIR.usage = usage
      const completedAt = this.now()
      const billing = billingCalculate({
        snapshot: ctx.snapshot,
        route: { config: ctx.route.config },
        providerModelId: candidate.providerModelId,
        usage,
        at: completedAt,
        clientId: ctx.client.clientId
      })
      ctx.attempts.push(attemptRecord(candidate, 'success', response.statusCode, performance.now() - attemptStart, undefined))
      const serialized = serializeResponse(
        ctx.protocolIn,
        responseIR,
        ctx.ir.model,
        responseIdOf(ctx.protocolIn, ctx.requestId),
        Math.floor(ctx.startedAt.getTime() / 1000)
      )
      const detailRef = await this.writeDetail(ctx, { prompt: promptOf(ctx.ir), response: responseIR.text, meta: { stream: false } })
      await this.finalizeSuccess(ctx, candidate, {
        usage,
        billing,
        completedAt,
        httpStatus: 200,
        ttftMs: null,
        outcome: 'success',
        detailRef
      })
      return { serialized }
    } catch (error) {
      const mapped = toGatewayError(error, ctx.signal)
      ctx.attempts.push(attemptRecord(candidate, 'error', upstreamStatusOf(error, mapped), performance.now() - attemptStart, mapped.code))
      throw error
    }
  }

  private async openStream(
    ctx: InvocationContext,
    candidate: ResolvedCandidate
  ): Promise<{ response: { statusCode: number; headers: Record<string, string | string[] | undefined>; body: AsyncIterable<Uint8Array> }; attemptStart: number }> {
    const attemptStart = performance.now()
    try {
      const target = this.buildTargetSnapshot(ctx.snapshot, candidate)
      const upstream = await this.prepareUpstream(
        ctx,
        candidate,
        target,
        buildUpstream(candidate.upstreamProtocol, ctx.ir, target),
        ctx.operation
      )
      const response = await this.runCandidateAttempt(ctx, candidate, (signal) =>
        this.transport
          .send({
            url: upstream.url,
            method: 'POST',
            headers: upstream.headers,
            body: JSON.stringify(upstream.body),
            ...(signal !== undefined ? { signal } : {}),
            requestTimeoutMs: ctx.requestTimeoutMs
          })
          .then(async (res) => {
            if (res.statusCode >= 400) {
              await readResponseBody(res.body as unknown as AsyncIterable<Uint8Array>).catch(() => Buffer.alloc(0))
              throw new UpstreamHttpError(res.statusCode, `Upstream returned HTTP ${res.statusCode}`)
            }
            return res
          })
      )
      ctx.attempts.push(attemptRecord(candidate, 'opened', response.statusCode, performance.now() - attemptStart, undefined))
      return {
        response: {
          statusCode: response.statusCode,
          headers: response.headers,
          body: response.body as unknown as AsyncIterable<Uint8Array>
        },
        attemptStart
      }
    } catch (error) {
      const mapped = toGatewayError(error, ctx.signal)
      ctx.attempts.push(attemptRecord(candidate, 'error', upstreamStatusOf(error, mapped), performance.now() - attemptStart, mapped.code))
      throw error
    }
  }

  private async *streamIterable(
    ctx: InvocationContext,
    candidate: ResolvedCandidate,
    opened: { response: { statusCode: number; headers: Record<string, string | string[] | undefined>; body: AsyncIterable<Uint8Array> }; attemptStart: number }
  ): AsyncGenerator<string> {
    const state = {
      id: responseIdOf(ctx.protocolIn, ctx.requestId),
      model: ctx.ir.model,
      created: Math.floor(ctx.startedAt.getTime() / 1000),
      sentRole: false,
      started: false
    }
    let text = ''
    let usage: Usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
    let ttftMs: number | null = null
    let finishReason = 'stop'
    let streamError: GatewayError | undefined
    let safariDone = false
    let sentAny = false
    try {
      const iterable = parseSseStream(opened.response.body, ctx.signal)
      for await (const message of iterable) {
        if (signalIsAborted(ctx.signal)) break
        let events: StreamEventIR[] = []
        try {
          events = parseUpstreamStreamEvent(candidate.upstreamProtocol, message.data, message.event)
        } catch {
          events = []
        }
        const endOfStream = message.data.trim() === '[DONE]'
        let responseCompleted = false
        for (const event of events) {
          if (event.type === 'text-delta') {
            if (ttftMs === null) ttftMs = performance.now() - ctx.startedPerf
            text += event.text
            for (const serialized of serializeStreamEvent(ctx.protocolIn, event, state)) {
              if (serialized.data === '[DONE]') safariDone = true
              yield formatSse(serialized)
              sentAny = true
            }
          } else if (event.type === 'usage') {
            usage = mergeUsage(usage, event.usage)
            for (const serialized of serializeStreamEvent(ctx.protocolIn, event, state)) {
              yield formatSse(serialized)
              sentAny = true
            }
          } else if (event.type === 'tool-call') {
            if (ttftMs === null) ttftMs = performance.now() - ctx.startedPerf
            for (const serialized of serializeStreamEvent(ctx.protocolIn, event, state)) {
              if (serialized.data === '[DONE]') safariDone = true
              yield formatSse(serialized)
              sentAny = true
            }
          } else if (event.type === 'finish') {
            finishReason = event.reason ?? finishReason
            responseCompleted = true
          } else if (event.type === 'error') {
            streamError = event.error
          }
        }
        if (
          endOfStream ||
          (responseCompleted &&
            (candidate.upstreamProtocol === 'openai-responses' ||
              candidate.upstreamProtocol === 'anthropic-messages' ||
              candidate.upstreamProtocol === 'gemini')) ||
          streamError !== undefined
        ) {
          break
        }
      }
      if (streamError === undefined && ctx.signal?.aborted !== true) {
        const finishEvents = serializeStreamEvent(ctx.protocolIn, { type: 'finish', reason: finishReason }, state)
        for (const serialized of finishEvents) {
          if (serialized.data === '[DONE]') {
            if (safariDone) continue
            safariDone = true
          }
          yield formatSse(serialized)
          sentAny = true
        }
      }
    } catch (error) {
      if (ctx.signal?.aborted !== true) {
        streamError = toGatewayError(error, ctx.signal)
        try {
          for (const serialized of serializeStreamEvent(ctx.protocolIn, { type: 'error', error: streamError }, state)) {
            if (serialized.data === '[DONE]') {
              if (safariDone) continue
              safariDone = true
            }
            yield formatSse(serialized)
            sentAny = true
          }
        } catch {
          // ignore serialization failures while aborting
        }
      }
    } finally {
      // Ensure the SSE stream is terminated even when no token was emitted.
      if (!sentAny && streamError !== undefined && ctx.signal?.aborted !== true) {
        // best-effort error frame for native chat clients
        yield formatSse({ data: JSON.stringify(streamError.toBody()) })
      }
      if (safariDone === false && ctx.protocolIn === 'openai-chat' && ctx.signal?.aborted !== true && streamError === undefined) {
        yield 'data: [DONE]\n\n'
      }
      const cancelled = signalIsAborted(ctx.signal)
      const completedAt = this.now()
      const durationMs = performance.now() - ctx.startedPerf
      if (cancelled) {
        const detailRef = await this.writeDetail(ctx, {
          prompt: promptOf(ctx.ir),
          response: text,
          meta: { stream: true, status: 'CANCELLED' }
        })
        await this.finalizeFailureStream(ctx, candidate, 'CANCELLED', 499, 'NMX_REQUEST_CANCELLED', durationMs, {
          usage,
          ttftMs,
          completedAt,
          detailRef
        })
      } else if (streamError !== undefined) {
        const detailRef = await this.writeDetail(ctx, {
          prompt: promptOf(ctx.ir),
          response: text,
          meta: { stream: true, error: streamError.code }
        })
        await this.finalizeFailureStream(ctx, candidate, 'ERROR', streamError.statusCode, streamError.code, durationMs, {
          usage,
          ttftMs,
          completedAt,
          detailRef
        })
      } else {
        const finalUsage = ensureUsage(usage, ctx.ir, text)
        const billing = billingCalculate({
          snapshot: ctx.snapshot,
          route: { config: ctx.route.config },
          providerModelId: candidate.providerModelId,
          usage: finalUsage,
          at: completedAt,
          clientId: ctx.client.clientId
        })
        const detailRef = await this.writeDetail(ctx, {
          prompt: promptOf(ctx.ir),
          response: text,
          meta: { stream: true }
        })
        await this.finalizeSuccess(ctx, candidate, {
          usage: finalUsage,
          billing,
          completedAt,
          httpStatus: 200,
          ttftMs,
          outcome: ctx.attempts.length > 1 ? 'fallback' : 'success',
          detailRef
        })
      }
    }
  }

  private async finalizeSuccess(
    ctx: InvocationContext,
    candidate: ResolvedCandidate,
    input: {
      usage: Usage
      billing: ReturnType<typeof billingCalculate>
      completedAt: Date
      httpStatus: number
      ttftMs: number | null
      outcome: 'success' | 'fallback'
      detailRef?: Record<string, unknown> | null
    }
  ): Promise<void> {
    const { usage, billing } = input
    await this.policy.recordQuota(
      ctx.client.clientId,
      ctx.quotaRules,
      { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, requests: 1 },
      input.completedAt
    )
    void this.policy
      .checkTokenRateLimit({
        clientId: ctx.client.clientId,
        routeId: ctx.route.routeId,
        modelFamily: ctx.modelFamily,
        rules: ctx.rateLimitRules,
        totalTokens: usage.totalTokens
      })
      .catch(() => undefined)
    const latencyMs = Math.round(performance.now() - ctx.startedPerf)
    const failover = ctx.attempts.some((attempt) => attempt.outcome === 'error')
    const draft: RequestLogDraft = {
      requestId: ctx.requestId,
      traceId: ctx.trace.traceId,
      status: 'SUCCESS',
      source: 'GATEWAY',
      clientId: ctx.client.clientId,
      appKeyId: ctx.client.appKeyId,
      routeId: ctx.route.routeId,
      routeCode: ctx.route.code,
      providerModelId: candidate.providerModelId,
      modelFamily: String(candidate.model.modelFamily ?? ctx.modelFamily),
      providerId: String(candidate.provider.providerId ?? candidate.model.providerId ?? ''),
      protocolIn: ctx.protocolIn,
      protocolOut: candidate.upstreamProtocol,
      operation: ctx.operation,
      stream: ctx.stream,
      httpStatus: input.httpStatus,
      errorCode: null,
      errorType: null,
      latencyMs,
      ttftMs: input.ttftMs,
      attempts: Math.max(1, ctx.attempts.length),
      failover,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      totalTokens: usage.totalTokens,
      cost: billing.cost,
      billed: billing.billed,
      currency: billing.currency,
      priced: billing.priced,
      requestedAt: ctx.startedAt,
      completedAt: input.completedAt,
      subjectJson: subjectJsonOf(ctx, candidate),
      usageJson: { ...usage },
      costJson: billing.costDetail,
      traceJson: traceJsonOf(ctx, candidate),
      metaJson: null,
      detailRefJson: input.detailRef ?? null
    }
    this.writeLog(draft)
    const event = telemetryEventOf(ctx, candidate, input.usage, billing.priced ? billing.currency : null, latencyMs, input.ttftMs, failover, 'SUCCESS', input.httpStatus, input.outcome, `${ctx.route.name} → ${String(candidate.model.upstreamModelId ?? '')}`)
    this.telemetry.record(event)
  }

  private recordFailure(input: {
    requestId: string
    traceId?: string
    protocolIn: GatewayProtocol
    startedAt: Date
    startedPerf: number
    client?: { clientId: string; clientCode: string; appKeyId: string }
    route?: ResolvedRoute
    ir?: GatewayRequestIR
    candidate?: ResolvedCandidate
    snapshot?: ConfigSnapshot
    attempts: Array<Record<string, unknown>>
    stream: boolean
    error: GatewayError
    operation: string
  }): void {
    const completedAt = this.now()
    const latencyMs = Math.round(performance.now() - input.startedPerf)
    const draft: RequestLogDraft = {
      requestId: input.requestId,
      traceId: input.traceId ?? input.requestId,
      status: input.error.code === 'NMX_REQUEST_CANCELLED' ? 'CANCELLED' : 'ERROR',
      source: 'GATEWAY',
      clientId: input.client?.clientId ?? null,
      appKeyId: input.client?.appKeyId ?? null,
      routeId: input.route?.routeId ?? null,
      routeCode: input.route?.code ?? null,
      providerModelId: input.candidate?.providerModelId ?? null,
      modelFamily: input.ir !== undefined ? (input.ir.model ?? null) : null,
      providerId: input.candidate?.provider ? String(input.candidate.provider.providerId ?? '') : null,
      protocolIn: input.protocolIn,
      protocolOut: input.candidate?.upstreamProtocol ?? null,
      operation: input.operation,
      stream: input.stream,
      httpStatus: input.error.statusCode,
      errorCode: input.error.code,
      errorType: input.error.type,
      latencyMs,
      ttftMs: null,
      attempts: Math.max(1, input.attempts.length),
      failover: input.attempts.length > 1,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      cost: null,
      billed: null,
      currency: null,
      priced: false,
      requestedAt: input.startedAt,
      completedAt,
      subjectJson: {
        clientCode: input.client?.clientCode ?? '',
        routeName: input.route?.name ?? input.ir?.model ?? '',
        displayName: input.ir?.model ?? '',
        errorMessage: input.error.message
      },
      usageJson: null,
      costJson: null,
      traceJson: { attempts: input.attempts },
      metaJson: { errorMessage: input.error.message }
    }
    if (input.client !== undefined || input.candidate !== undefined || input.error.statusCode !== 401) {
      this.writeLog(draft)
    }
    const event: GatewayTelemetryEvent = {
      at: input.startedAt.getTime(),
      requestId: input.requestId,
      routeCode: input.route?.code ?? '',
      routeName: input.route?.name ?? '',
      clientCode: input.client?.clientCode ?? '',
      modelName: input.ir?.model ?? '',
      providerName: input.candidate ? String(input.candidate.provider.name ?? '') : '',
      providerCode: input.candidate ? String(input.candidate.provider.code ?? '') : '',
      protocol: input.protocolIn,
      stream: input.stream,
      status: input.error.code === 'NMX_REQUEST_CANCELLED' ? 'CANCELLED' : 'ERROR',
      httpStatus: input.error.statusCode,
      latencyMs,
      ttftMs: null,
      failover: input.attempts.length > 1,
      attempts: Math.max(1, input.attempts.length),
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      currency: null,
      cost: null,
      outcome: 'failed',
      summary: input.error.message,
      failureCode: input.error.code
    }
    this.telemetry.record(event)
  }

  private async finalizeFailureStream(
    ctx: InvocationContext,
    candidate: ResolvedCandidate,
    status: 'ERROR' | 'CANCELLED',
    httpStatus: number,
    code: string,
    durationMs: number,
    extra: { usage: Usage; ttftMs: number | null; completedAt: Date; detailRef?: Record<string, unknown> | null }
  ): Promise<void> {
    const draft: RequestLogDraft = {
      requestId: ctx.requestId,
      traceId: ctx.trace.traceId,
      status,
      source: 'GATEWAY',
      clientId: ctx.client.clientId,
      appKeyId: ctx.client.appKeyId,
      routeId: ctx.route.routeId,
      routeCode: ctx.route.code,
      providerModelId: candidate.providerModelId,
      modelFamily: String(candidate.model.modelFamily ?? ctx.modelFamily),
      providerId: String(candidate.provider.providerId ?? ''),
      protocolIn: ctx.protocolIn,
      protocolOut: candidate.upstreamProtocol,
      operation: ctx.operation,
      stream: true,
      httpStatus,
      errorCode: code,
      errorType: status === 'CANCELLED' ? 'cancelled' : 'upstream_error',
      latencyMs: Math.round(durationMs),
      ttftMs: extra.ttftMs,
      attempts: Math.max(1, ctx.attempts.length),
      failover: ctx.attempts.length > 1,
      inputTokens: extra.usage.inputTokens,
      outputTokens: extra.usage.outputTokens,
      totalTokens: extra.usage.totalTokens,
      cost: null,
      billed: null,
      currency: null,
      priced: false,
      requestedAt: ctx.startedAt,
      completedAt: extra.completedAt,
      subjectJson: subjectJsonOf(ctx, candidate),
      usageJson: { ...extra.usage },
      costJson: null,
      traceJson: traceJsonOf(ctx, candidate),
      metaJson: { errorMessage: code },
      detailRefJson: extra.detailRef ?? null
    }
    this.writeLog(draft)
    this.telemetry.record(
      telemetryEventOf(
        ctx,
        candidate,
        extra.usage,
        null,
        Math.round(durationMs),
        extra.ttftMs,
        draft.failover === true,
        status,
        httpStatus,
        'failed',
        code
      )
    )
  }

  private async writeDetail(
    ctx: InvocationContext,
    entry: { prompt: unknown; response: unknown; meta?: Record<string, unknown> }
  ): Promise<Record<string, unknown> | null> {
    if (this.detailWriter === undefined) return null
    const policy = String(ctx.snapshot.serviceSettings.logContentPolicy ?? 'METADATA_ONLY').toUpperCase()
    if (policy !== 'FULL') return null
    try {
      return await this.detailWriter({
        requestId: ctx.requestId,
        prompt: entry.prompt,
        response: entry.response,
        meta: {
          model: ctx.ir.model,
          routeCode: ctx.route.code,
          protocolIn: ctx.protocolIn,
          ...(entry.meta ?? {})
        }
      })
    } catch {
      return null
    }
  }

  private writeLog(draft: RequestLogDraft): void {
    if (this.requestLogWriter === undefined) return
    try {
      const result = this.requestLogWriter(draft)
      if (result && typeof (result as Promise<unknown>).catch === 'function') {
        ;(result as Promise<unknown>).catch(() => undefined)
      }
    } catch {
      // logging must never affect gateway responses
    }
  }

  private errorResponse(error: GatewayError, requestId: string): GatewayNativeResponse {
    const headers: Record<string, string> = { 'x-request-id': requestId }
    if (error.retryAfterMs !== undefined) {
      headers['retry-after'] = String(Math.max(1, Math.ceil(error.retryAfterMs / 1000)))
    }
    return jsonResponse(error.statusCode, error.toBody(), headers)
  }
}

function signalIsAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
}

function rateLimitMessage(ruleName?: string): string {
  return ruleName ? `Rate limit exceeded: ${ruleName}` : 'Rate limit exceeded'
}

function ensureUsage(usage: Usage | undefined, ir: GatewayRequestIR, text: string): Usage {
  const input = usage?.inputTokens ?? 0
  const output = usage?.outputTokens ?? 0
  const total = usage?.totalTokens ?? input + output
  if (total > 0) {
    return {
      inputTokens: input,
      outputTokens: output,
      totalTokens: total,
      ...(usage?.cacheReadTokens !== undefined ? { cacheReadTokens: usage.cacheReadTokens } : {}),
      ...(usage?.cacheWriteTokens !== undefined ? { cacheWriteTokens: usage.cacheWriteTokens } : {})
    }
  }
  const rawMessages = (ir.raw.messages ?? ir.raw.input ?? '') as unknown
  const estimatedInput = estimateTokens(typeof rawMessages === 'string' ? rawMessages : JSON.stringify(rawMessages))
  const estimatedOutput = estimateTokens(text)
  return {
    inputTokens: estimatedInput,
    outputTokens: estimatedOutput,
    totalTokens: estimatedInput + estimatedOutput
  }
}

function promptOf(ir: GatewayRequestIR): unknown {
  return ir.raw.messages ?? ir.raw.input ?? null
}

function responseIdOf(protocolIn: GatewayProtocol, requestId: string): string {
  if (protocolIn === 'openai-responses') return `resp_${requestId}`
  if (protocolIn === 'anthropic-messages') return `msg_${requestId}`
  return `chatcmpl-${requestId}`
}

function operationOf(protocolIn: GatewayProtocol): string {
  if (protocolIn === 'openai-responses') return 'responses'
  if (protocolIn === 'anthropic-messages') return 'messages'
  if (protocolIn === 'openai-embeddings') return 'embeddings'
  return 'chat.completions'
}

function toolAllowed(
  config: Record<string, unknown>,
  toolId: string,
  tool: { name: string; qualifiedName: string; pluginId?: string }
): boolean {
  const grants = config.toolGrants
  if (!Array.isArray(grants) || grants.length === 0) return false
  const candidates = [toolId, tool.name, tool.qualifiedName, tool.pluginId, tool.pluginId !== undefined ? `${tool.pluginId}:*` : undefined]
  for (const raw of grants) {
    if (raw === '*') return true
    if (typeof raw === 'string' && candidates.includes(raw)) return true
    if (raw && typeof raw === 'object') {
      const grant = raw as Record<string, unknown>
      if (grant.enabled === false) continue
      const id = grant.toolId ?? grant.name ?? grant.id
      if (typeof id === 'string' && candidates.includes(id)) return true
    }
  }
  return false
}

function toolInvocationError(error: unknown): GatewayError {
  const candidate = error as { code?: string; message?: string } | undefined
  if (candidate?.code === 'PLUGIN_TOOL_NOT_FOUND' || candidate?.code === 'PLUGIN_NOT_FOUND') {
    return new GatewayError({ statusCode: 404, code: 'NMX_TOOL_NOT_FOUND', type: 'invalid_request_error', message: candidate.message ?? 'Tool not found' })
  }
  if (candidate?.code === 'PLUGIN_VALIDATION' || candidate?.code === 'PLUGIN_OUTPUT_INVALID') {
    return new GatewayError({ statusCode: 400, code: 'NMX_INVALID_REQUEST', type: 'invalid_request_error', message: candidate.message ?? 'Invalid tool input' })
  }
  return new GatewayError({ statusCode: 502, code: 'NMX_TOOL_ERROR', type: 'server_error', message: 'Tool invocation failed' })
}

function toToolGatewayError(error: unknown, signal?: AbortSignal): GatewayError {
  if (error instanceof GatewayError) return error
  if (signal?.aborted === true) {
    return new GatewayError({ statusCode: 499, code: 'NMX_REQUEST_CANCELLED', type: 'invalid_request_error', message: 'Request cancelled' })
  }
  return toolInvocationError(error)
}

function attemptRecord(
  candidate: ResolvedCandidate,
  outcome: 'success' | 'error' | 'opened',
  statusCode: number,
  durationMs: number,
  errorCode: string | undefined
): Record<string, unknown> {
  return {
    providerModelId: candidate.providerModelId,
    providerCode: candidate.provider.code,
    providerName: candidate.provider.name,
    upstreamModelId: candidate.model.upstreamModelId,
    protocol: candidate.upstreamProtocol,
    outcome,
    statusCode,
    durationMs: Math.round(durationMs),
    ...(errorCode !== undefined ? { errorCode } : {})
  }
}

function upstreamStatusOf(error: unknown, mapped: GatewayError): number {
  if (error && typeof error === 'object' && typeof (error as { statusCode?: unknown }).statusCode === 'number') {
    return (error as { statusCode: number }).statusCode
  }
  return mapped.statusCode
}

function subjectJsonOf(ctx: InvocationContext, candidate: ResolvedCandidate): Record<string, unknown> {
  const providerCode = String(candidate.provider.code ?? '')
  const providerName = String(candidate.provider.name ?? '')
  const upstreamModelId = String(candidate.model.upstreamModelId ?? '')
  const displayName = String(candidate.model.displayName ?? upstreamModelId)
  const modelFamily = String(candidate.model.modelFamily ?? ctx.modelFamily)
  return {
    clientCode: ctx.client.clientCode,
    clientName: ctx.client.clientCode,
    routeName: ctx.route.name,
    routeAlias: ctx.route.alias,
    providerCode,
    providerName,
    modelFamily,
    displayName,
    resolvedProviderModel: {
      providerModelId: candidate.providerModelId,
      providerCode,
      providerName,
      upstreamModelId,
      displayName,
      modelFamily
    }
  }
}

function traceJsonOf(ctx: InvocationContext, candidate: ResolvedCandidate): Record<string, unknown> {
  return {
    traceContext: {
      traceId: ctx.trace.traceId,
      spanId: ctx.trace.spanId,
      parentSpanId: ctx.trace.parentSpanId,
      sampled: ctx.trace.sampled,
      traceparent: ctx.trace.traceparent
    },
    decision: {
      strategy: ctx.route.strategy ?? 'FIXED',
      ruleName: ctx.route.strategy ?? 'FIXED',
      ruleSummary: `路由 ${ctx.route.code} 选择 ${String(candidate.provider.code ?? '')}~${String(candidate.model.upstreamModelId ?? '')}`,
      ruleDetail: `${String(candidate.provider.name ?? '')} / ${String(candidate.model.upstreamModelId ?? '')}`,
      steps: ctx.attempts.map(
        (attempt) =>
          `${String(attempt.providerCode ?? '')} ${String(attempt.outcome ?? '')}${attempt.errorCode ? ` (${String(attempt.errorCode)})` : ''}`
      )
    },
    attempts: ctx.attempts
  }
}

function telemetryEventOf(
  ctx: InvocationContext,
  candidate: ResolvedCandidate,
  usage: Usage,
  currency: string | null,
  latencyMs: number,
  ttftMs: number | null,
  failover: boolean,
  status: 'SUCCESS' | 'ERROR' | 'CANCELLED',
  httpStatus: number,
  outcome: 'success' | 'fallback' | 'failed',
  summary: string
): GatewayTelemetryEvent {
  return {
    at: ctx.startedAt.getTime(),
    requestId: ctx.requestId,
    routeCode: ctx.route.code,
    routeName: ctx.route.name,
    clientCode: ctx.client.clientCode,
    modelName: String(candidate.model.displayName ?? candidate.model.upstreamModelId ?? ''),
    providerName: String(candidate.provider.name ?? ''),
    providerCode: String(candidate.provider.code ?? ''),
    protocol: ctx.protocolIn,
    stream: ctx.stream,
    status,
    httpStatus,
    latencyMs,
    ttftMs,
    failover,
    attempts: Math.max(1, ctx.attempts.length),
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    totalTokens: usage.totalTokens,
    currency,
    cost: null,
    outcome,
    summary,
    ...(status === 'ERROR' ? { failureCode: summary } : {})
  }
}
