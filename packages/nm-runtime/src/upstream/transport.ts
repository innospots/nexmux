import { Agent, request as undiciRequest } from 'undici'
import type { Readable } from 'node:stream'

export interface UpstreamRequestOptions {
  url: string
  method?: string
  headers?: Record<string, string>
  body?: string | Buffer
  signal?: AbortSignal
  connectTimeoutMs?: number
  requestTimeoutMs?: number
}

export interface UpstreamTransportResponse {
  statusCode: number
  headers: Record<string, string | string[] | undefined>
  body: Readable
}

export interface UpstreamTransportOptions {
  connectTimeoutMs?: number
  keepAliveTimeoutMs?: number
  maxConnections?: number
  pipelining?: number
}

/** Transport seam for upstream provider calls (tests inject deterministic fakes). */
export interface UpstreamTransport {
  send(request: UpstreamRequestOptions): Promise<UpstreamTransportResponse>
  close?(): Promise<void>
}

/** Upstream network/timeout failure carrying a stable code for retry/failover logic. */
export class UpstreamTransportError extends Error {
  readonly code: string
  readonly statusCode?: number
  readonly retryable: boolean
  readonly circuitFailure: boolean

  constructor(input: { code: string; message: string; statusCode?: number; retryable?: boolean; circuitFailure?: boolean }) {
    super(input.message)
    this.name = 'UpstreamTransportError'
    this.code = input.code
    this.statusCode = input.statusCode
    this.retryable = input.retryable ?? true
    this.circuitFailure = input.circuitFailure ?? true
  }
}

function causeCode(error: unknown): string {
  if (!error || typeof error !== 'object') return 'UPSTREAM_ERROR'
  const candidate = error as { code?: unknown; name?: unknown; cause?: unknown }
  if (typeof candidate.code === 'string' && candidate.code !== '') return candidate.code
  if (candidate.cause && typeof candidate.cause === 'object') {
    const nested = (candidate.cause as { code?: unknown }).code
    if (typeof nested === 'string' && nested !== '') return nested
  }
  if (candidate.name === 'AbortError' || candidate.name === 'TimeoutError') return 'ABORT_ERR'
  return 'UPSTREAM_ERROR'
}

export function normalizeUpstreamError(error: unknown): UpstreamTransportError {
  if (error instanceof UpstreamTransportError) return error
  const code = causeCode(error)
  const aborted = code === 'ABORT_ERR' || code === 'UND_ERR_ABORTED'
  const message = error instanceof Error ? error.message : 'Upstream request failed'
  return new UpstreamTransportError({
    code,
    message: aborted ? 'Request aborted' : `Upstream request failed: ${code}`,
    ...(aborted ? { retryable: false, circuitFailure: false } : {})
  })
}

/** Undici-based transport with a shared Agent connection pool and timeouts. */
export class UndiciTransport implements UpstreamTransport {
  private readonly agent: Agent
  private readonly defaultConnectTimeoutMs: number

  constructor(options: UpstreamTransportOptions = {}) {
    this.defaultConnectTimeoutMs = options.connectTimeoutMs ?? 10_000
    this.agent = new Agent({
      connect: { timeout: this.defaultConnectTimeoutMs },
      keepAliveTimeout: options.keepAliveTimeoutMs ?? 30_000,
      keepAliveMaxTimeout: Math.max(options.keepAliveTimeoutMs ?? 30_000, 60_000),
      connections: options.maxConnections ?? 128,
      pipelining: options.pipelining ?? 1
    })
  }

  async send(request: UpstreamRequestOptions): Promise<UpstreamTransportResponse> {
    try {
      const response = await undiciRequest(request.url, {
        method: (request.method ?? 'POST') as 'POST' | 'GET' | 'PUT' | 'PATCH' | 'DELETE',
        headers: request.headers,
        body: request.body,
        signal: request.signal,
        dispatcher: this.agent,
        ...(request.requestTimeoutMs !== undefined
          ? { headersTimeout: request.requestTimeoutMs, bodyTimeout: request.requestTimeoutMs }
          : {})
      })
      return {
        statusCode: response.statusCode,
        headers: response.headers as Record<string, string | string[] | undefined>,
        body: response.body as unknown as Readable
      }
    } catch (error) {
      throw normalizeUpstreamError(error)
    }
  }

  async close(): Promise<void> {
    await this.agent.close()
  }
}

/** Collect an upstream response body into a Buffer. */
export async function readResponseBody(body: AsyncIterable<Uint8Array | string>): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of body) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

export async function readJsonBody(body: AsyncIterable<Uint8Array | string>): Promise<unknown> {
  const buffer = await readResponseBody(body)
  const text = buffer.toString('utf8')
  if (text.trim() === '') return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

export function headerValue(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | undefined {
  const raw = headers[name.toLowerCase()] ?? headers[name]
  if (Array.isArray(raw)) return raw[0]
  return raw
}
