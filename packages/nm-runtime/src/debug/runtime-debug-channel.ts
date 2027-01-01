import { estimateTokens, normalizeUsage, type GatewayRequestIR, type Usage } from '../protocol/ir.js'
import {
  buildUpstream,
  normalizeUpstreamProtocol,
  parseUpstreamResponse
} from '../protocol/registry.js'
import { readJsonBody, type UpstreamTransport } from '../upstream/transport.js'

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

/** Runtime-side debug channel: performs a single non-stream upstream call for the console debug page. */
export class RuntimeDebugChannel {
  constructor(
    private readonly transport: UpstreamTransport,
    private readonly timeoutMs = 30_000
  ) {}

  async invoke(rawRequest: unknown): Promise<RuntimeDebugResponseLike> {
    const request = rawRequest as RuntimeDebugRequestLike
    const startedPerf = performance.now()
    try {
      let upstreamProtocol
      try {
        upstreamProtocol = normalizeUpstreamProtocol(request.protocol)
      } catch {
        throw new DebugUpstreamError(502, `Unsupported provider protocol: ${request.protocol}`)
      }
      const params = request.chatParams ?? {}
      const system = request.systemPrompt !== undefined && request.systemPrompt !== '' ? [request.systemPrompt] : []
      const ir: GatewayRequestIR = {
        protocolIn: 'openai-chat',
        model: request.routeAlias ?? request.routeCode ?? request.modelCode,
        stream: false,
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
      if (error instanceof DebugUpstreamError) throw error
      const message = error instanceof Error ? error.message : 'Upstream call failed'
      throw new DebugUpstreamError(502, sanitize(message, request.apiKey ?? ''))
    }
  }
}
