import {
  estimateTokens,
  mergeUsage,
  normalizeUsage,
  type GatewayRequestIR,
  type StreamEventIR,
  type Usage
} from '../protocol/ir.js'
import {
  buildUpstream,
  normalizeUpstreamProtocol,
  parseUpstreamResponse,
  parseUpstreamStreamEvent
} from '../protocol/registry.js'
import { parseSseStream } from '../upstream/sse.js'
import { readJsonBody, readResponseBody, type UpstreamTransport } from '../upstream/transport.js'

export interface RuntimeDebugRequestLike {
  kind: 'model' | 'client'
  requestId: string
  modelCode: string
  modelName: string
  providerCode: string
  providerName: string
  protocol: string
  baseUrl: string
  upstreamModelId: string
  apiKey: string
  systemPrompt?: string
  text: string
  chatParams?: Record<string, unknown>
  routeAlias?: string
  routeCode?: string
  routeTag?: string
  stream: boolean
  /** Optional abort signal used by the streaming debug path. */
  signal?: AbortSignal
}

export interface RuntimeDebugResponseLike {
  reply: string
  tokensIn: number
  tokensOut: number
  ttftMs: number
  latencyMs: number
  status: number
  requestId?: string
  requestJson?: string
  responseJson?: string
  target?: string
  routeGroup?: string
  quotaPreview?: string
  rateLimitResult?: string
}

export interface RuntimeDebugStreamChunk {
  delta?: string
  meta?: RuntimeDebugResponseLike
}

class DebugUpstreamError extends Error {
  readonly statusCode: number

  constructor(statusCode: number, message: string) {
    super(message)
    this.name = 'DebugUpstreamError'
    this.statusCode = statusCode
  }
}

function sanitize(message: string, apiKey: string): string {
  let text = apiKey !== '' ? message.split(apiKey).join('***') : message
  text = text.replace(/sk-[A-Za-z0-9_-]{6,}/g, 'sk-***')
  text = text.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer ***')
  return text
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function buildIr(request: RuntimeDebugRequestLike, stream: boolean): GatewayRequestIR {
  const params = request.chatParams ?? {}
  const system = request.systemPrompt !== undefined && request.systemPrompt !== '' ? [request.systemPrompt] : []
  return {
    protocolIn: 'openai-chat',
    model: request.routeAlias ?? request.routeCode ?? request.modelCode,
    stream,
    system,
    messages: [{ role: 'user', content: request.text }],
    parameters: {
      ...(numberOrUndefined(params.temperature) !== undefined ? { temperature: numberOrUndefined(params.temperature) } : {}),
      ...(numberOrUndefined(params.topP) !== undefined ? { topP: numberOrUndefined(params.topP) } : {}),
      ...(numberOrUndefined(params.maxTokens) !== undefined ? { maxTokens: numberOrUndefined(params.maxTokens) } : {}),
      ...(typeof params.reasoningEffort === 'string' ? { reasoningEffort: params.reasoningEffort } : {})
    },
    raw: {
      model: request.routeAlias ?? request.routeCode ?? request.modelCode,
      messages: [
        ...system.map((content) => ({ role: 'system', content })),
        { role: 'user', content: request.text }
      ]
    }
  }
}

function resolveProtocol(request: RuntimeDebugRequestLike): ReturnType<typeof normalizeUpstreamProtocol> {
  try {
    return normalizeUpstreamProtocol(request.protocol)
  } catch {
    throw new DebugUpstreamError(502, `Unsupported provider protocol: ${request.protocol}`)
  }
}

function errorMessageOf(error: unknown, request: RuntimeDebugRequestLike): DebugUpstreamError {
  if (error instanceof DebugUpstreamError) return error
  const message = error instanceof Error ? error.message : 'Upstream call failed'
  return new DebugUpstreamError(502, sanitize(message, request.apiKey ?? ''))
}

/** Runtime-side debug channel: performs real upstream calls (non-stream JSON and streaming SSE). */
export class RuntimeDebugChannel {
  constructor(
    private readonly transport: UpstreamTransport,
    private readonly timeoutMs = 30_000
  ) {}

  async invoke(rawRequest: unknown): Promise<RuntimeDebugResponseLike> {
    const request = rawRequest as RuntimeDebugRequestLike
    const startedPerf = performance.now()
    try {
      const upstreamProtocol = resolveProtocol(request)
      const ir = buildIr(request, false)
      const upstream = buildUpstream(upstreamProtocol, ir, {
        baseUrl: request.baseUrl,
        upstreamModelId: request.upstreamModelId,
        secret: request.apiKey
      })
      const response = await this.transport.send({
        url: upstream.url,
        method: 'POST',
        headers: upstream.headers,
        body: JSON.stringify(upstream.body),
        ...(request.signal !== undefined ? { signal: request.signal } : {}),
        requestTimeoutMs: this.timeoutMs
      })
      const json = await readJsonBody(response.body as unknown as AsyncIterable<Uint8Array>)
      if (response.statusCode >= 400) {
        const raw = json && typeof json === 'object' ? JSON.stringify(json) : String(json ?? '')
        throw new DebugUpstreamError(
          response.statusCode,
          sanitize(`Upstream returned HTTP ${response.statusCode}${raw !== '' ? `: ${raw.slice(0, 200)}` : ''}`, request.apiKey)
        )
      }
      const parsed = parseUpstreamResponse(upstreamProtocol, json, ir)
      const latencyMs = Math.round(performance.now() - startedPerf)
      const usage: Usage = parsed.usage.totalTokens > 0
        ? parsed.usage
        : normalizeUsage({ input_tokens: estimateTokens(JSON.stringify(ir.raw.messages ?? '')), output_tokens: estimateTokens(parsed.text) })
      return {
        reply: parsed.text,
        tokensIn: usage.inputTokens,
        tokensOut: usage.outputTokens,
        ttftMs: latencyMs,
        latencyMs,
        status: response.statusCode,
        requestId: request.requestId,
        requestJson: JSON.stringify(upstream.body),
        responseJson: typeof json === 'string' ? json : JSON.stringify(json),
        target: `${request.modelName} · ${request.providerName}`,
        routeGroup: request.routeTag && request.routeTag !== '' ? request.routeTag : 'default',
        quotaPreview: '—',
        rateLimitResult: '—'
      }
    } catch (error) {
      throw errorMessageOf(error, request)
    }
  }

  /**
   * Stream a real upstream SSE response. Text deltas are yielded as they
   * arrive; a final `meta` chunk carries usage, TTFT and request/response
   * snapshots for the debug UI.
   */
  async *stream(rawRequest: unknown): AsyncGenerator<RuntimeDebugStreamChunk> {
    const request = rawRequest as RuntimeDebugRequestLike
    const startedPerf = performance.now()
    try {
      const upstreamProtocol = resolveProtocol(request)
      const ir = buildIr(request, true)
      const upstream = buildUpstream(upstreamProtocol, ir, {
        baseUrl: request.baseUrl,
        upstreamModelId: request.upstreamModelId,
        secret: request.apiKey
      })
      const response = await this.transport.send({
        url: upstream.url,
        method: 'POST',
        headers: upstream.headers,
        body: JSON.stringify(upstream.body),
        ...(request.signal !== undefined ? { signal: request.signal } : {}),
        requestTimeoutMs: this.timeoutMs
      })
      if (response.statusCode >= 400) {
        const body = await readResponseBody(response.body as unknown as AsyncIterable<Uint8Array | string>)
          .then((buffer) => buffer.toString('utf8'))
          .catch(() => '')
        throw new DebugUpstreamError(
          response.statusCode,
          sanitize(`Upstream returned HTTP ${response.statusCode}${body !== '' ? `: ${body.slice(0, 200)}` : ''}`, request.apiKey)
        )
      }
      let reply = ''
      let ttftMs: number | null = null
      let finishReason = 'stop'
      let usage: Usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
      for await (const message of parseSseStream(
        response.body as unknown as AsyncIterable<Uint8Array | string>,
        request.signal
      )) {
        if (message.data.trim() === '[DONE]') break
        let events: StreamEventIR[] = []
        try {
          events = parseUpstreamStreamEvent(upstreamProtocol, message.data, message.event)
        } catch {
          events = []
        }
        for (const event of events) {
          if (event.type === 'text-delta') {
            if (ttftMs === null) ttftMs = Math.round(performance.now() - startedPerf)
            reply += event.text
            if (event.text !== '') yield { delta: event.text }
          } else if (event.type === 'usage') {
            usage = mergeUsage(usage, event.usage)
          } else if (event.type === 'finish') {
            finishReason = event.reason ?? finishReason
          } else if (event.type === 'error') {
            throw new DebugUpstreamError(
              event.error.statusCode >= 400 ? event.error.statusCode : 502,
              sanitize(event.error.message, request.apiKey)
            )
          }
        }
      }
      const latencyMs = Math.round(performance.now() - startedPerf)
      if (usage.totalTokens <= 0) {
        usage = normalizeUsage({
          input_tokens: estimateTokens(JSON.stringify(ir.raw.messages ?? '')),
          output_tokens: estimateTokens(reply)
        })
      }
      const responseJson = JSON.stringify({
        id: request.requestId,
        model: request.routeAlias ?? request.routeCode ?? request.modelCode,
        choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: finishReason }],
        usage: {
          prompt_tokens: usage.inputTokens,
          completion_tokens: usage.outputTokens,
          total_tokens: usage.totalTokens
        }
      })
      yield {
        meta: {
          reply,
          tokensIn: usage.inputTokens,
          tokensOut: usage.outputTokens,
          ttftMs: ttftMs ?? latencyMs,
          latencyMs,
          status: response.statusCode,
          requestId: request.requestId,
          requestJson: JSON.stringify(upstream.body),
          responseJson,
          target: `${request.modelName} · ${request.providerName}`,
          routeGroup: request.routeTag && request.routeTag !== '' ? request.routeTag : 'default',
          quotaPreview: '—',
          rateLimitResult: '—'
        }
      }
    } catch (error) {
      throw errorMessageOf(error, request)
    }
  }
}
