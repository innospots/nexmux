import { Readable } from 'node:stream'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { AppKeySecretHasher, CredentialCipher, type ConfigSnapshot } from '@nexmux/nm-core'
import {
  GatewayPolicyEngine,
  GatewayService,
  HttpSnapshotSource,
  RuntimeDebugChannel,
  RuntimeTelemetry,
  SnapshotManager,
  UndiciTransport,
  type UpstreamRequestOptions,
  type UpstreamTransport,
  type UpstreamTransportResponse
} from '../src/index.js'

const HTTPS = 'https://mock.local/v1'

class MockTransport implements UpstreamTransport {
  readonly calls: UpstreamRequestOptions[] = []
  handler: (request: UpstreamRequestOptions, index: number) => Promise<{
    statusCode?: number
    headers?: Record<string, string>
    body: Readable | string | AsyncIterable<Uint8Array | string>
  }>

  constructor(
    handler: (request: UpstreamRequestOptions, index: number) => Promise<{
      statusCode?: number
      headers?: Record<string, string>
      body: Readable | string | AsyncIterable<Uint8Array | string>
    }>
  ) {
    this.handler = handler
  }

  async send(request: UpstreamRequestOptions): Promise<UpstreamTransportResponse> {
    this.calls.push(request)
    const result = await this.handler(request, this.calls.length)
    let body: Readable
    if (typeof result.body === 'string') {
      body = Readable.from([Buffer.from(result.body)])
    } else if (result.body instanceof Readable) {
      body = result.body
    } else {
      body = Readable.from(result.body as AsyncIterable<Uint8Array | string>)
    }
    return {
      statusCode: result.statusCode ?? 200,
      headers: result.headers ?? { 'content-type': 'application/json' },
      body
    }
  }
}

function jsonBody(value: unknown): string {
  return JSON.stringify(value)
}

function streamFrom(chunks: string[]): Readable {
  return Readable.from(chunks.map((chunk) => Buffer.from(chunk)))
}

function okChat(overrides: Record<string, unknown> = {}) {
  return {
    id: 'upstream-1',
    object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content: 'hello from upstream' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
    ...overrides
  }
}

function sseText(chunks: string[]): string {
  return chunks.join('')
}

const cipher = new CredentialCipher(Buffer.alloc(32, 9))
const hasher = new AppKeySecretHasher('gateway-test-pepper-0123456789')
const appKey = hasher.generate()

function makeSnapshot(mutate?: (snapshot: MutableSnapshot) => void): ConfigSnapshot {
  const snapshot: MutableSnapshot = {
    snapshotHash: 'hash-initial',
    generatedAt: new Date().toISOString(),
    providers: {
      prv_1: {
        providerId: 'prv_1',
        code: 'mock',
        name: 'Mock Provider',
        protocol: 'openai-chat',
        baseUrl: HTTPS,
        status: 'ENABLED',
        healthStatus: 'HEALTHY',
        available: true,
        advanced: null
      }
    },
    credentials: {
      pcr_1: {
        credentialId: 'pcr_1',
        providerId: 'prv_1',
        status: 'ENABLED',
        hint: null,
        secretEnvelope: cipher.encrypt('sk-upstream-secret-0001').cipher,
        weight: 100,
        priority: null,
        keyVersion: 1
      }
    },
    providerModels: {
      pmd_1: {
        providerModelId: 'pmd_1',
        providerId: 'prv_1',
        upstreamModelId: 'mock-model',
        modelFamily: 'mock:mock-model',
        enabled: true,
        config: null,
        costPriceBookCode: 'cost-book',
        costRate: 1
      }
    },
    routes: {
      rte_1: {
        routeId: 'rte_1',
        code: 'general',
        alias: 'general',
        status: 'ENABLED',
        strategy: 'FIXED',
        path: '/v1/chat/completions',
        protocol: 'openai-chat',
        operation: 'chat.completions',
        config: {
          members: [{ providerModelId: 'pmd_1', weight: 100, priority: 0, order: 0, status: 'ENABLED' }],
          pricing: { sellPriceBookCode: 'sell-book' }
        },
        currentRouteVersionId: 'rts_1'
      }
    },
    modelAliases: { general: 'rte_1' },
    clients: {
      clt_1: {
        clientId: 'clt_1',
        code: 'gw-1',
        name: 'Gateway 1',
        status: 'ENABLED',
        expiresAt: null,
        externalProtocols: ['openai-chat', 'openai-responses'],
        externalPath: null,
        allowModelList: true,
        config: {
          routeGrants: [{ routeId: 'rte_1', routeCode: 'general', enabled: true }],
          quotaRules: [],
          rateLimitRules: []
        }
      }
    },
    appKeys: {
      cak_1: {
        appKeyId: 'cak_1',
        clientId: 'clt_1',
        status: 'ACTIVE',
        secretHash: appKey.secretHash,
        secretVersion: 1,
        expiresAt: null
      }
    },
    priceBooks: {
      pbr_cost: {
        priceBookId: 'pbr_cost',
        code: 'cost-book',
        purpose: 'COST',
        version: 1,
        currency: 'USD',
        effectiveAt: null,
        tiers: [{ upto: null, input: '2', output: '8', cacheRead: null, cacheWrite: null }],
        timeRules: []
      },
      pbr_sell: {
        priceBookId: 'pbr_sell',
        code: 'sell-book',
        purpose: 'SELL',
        version: 1,
        currency: 'USD',
        effectiveAt: null,
        tiers: [{ upto: null, input: '4', output: '16', cacheRead: null, cacheWrite: null }],
        timeRules: []
      }
    },
    serviceSettings: { requestTimeoutMs: 1000, upstreamConnectTimeoutMs: 500 }
  }
  mutate?.(snapshot)
  return snapshot as unknown as ConfigSnapshot
}

interface MutableSnapshot {
  [key: string]: unknown
  providers: Record<string, Record<string, unknown>>
  credentials: Record<string, Record<string, unknown>>
  providerModels: Record<string, Record<string, unknown>>
  routes: Record<string, Record<string, unknown>>
  clients: Record<string, Record<string, unknown>>
  appKeys: Record<string, Record<string, unknown>>
  priceBooks: Record<string, Record<string, unknown>>
  serviceSettings: Record<string, unknown>
  snapshotHash: string
  generatedAt: string
}

async function setup(
  options: {
    handler?: ConstructorParameters<typeof MockTransport>[0]
    snapshot?: ConfigSnapshot
    policyOptions?: ConstructorParameters<typeof GatewayPolicyEngine>[0]
  } = {}
) {
  const snapshot = options.snapshot ?? makeSnapshot()
  let sourceCalls = 0
  const manager = new SnapshotManager({
    source: {
      get: async () => {
        sourceCalls += 1
        return snapshot
      }
    }
  })
  await manager.refresh()
  const transport = new MockTransport(
    options.handler ??
      (async () => ({ body: jsonBody(okChat()) }))
  )
  const telemetry = new RuntimeTelemetry()
  const logs: Array<Record<string, unknown>> = []
  const service = new GatewayService({
    snapshotManager: manager,
    transport,
    telemetry,
    cipher,
    appKeyHasher: hasher,
    requestLogWriter: (draft) => {
      logs.push(draft as unknown as Record<string, unknown>)
    },
    policyOptions: { telemetry, ...(options.policyOptions ?? {}) }
  })
  return { service, manager, transport, telemetry, logs, snapshot, sourceCalls: () => sourceCalls }
}

const authHeaders = { authorization: `Bearer ${appKey.plaintext}` }

function parseBody(response: { body: unknown }): Record<string, unknown> {
  return JSON.parse(String(response.body)) as Record<string, unknown>
}

async function collectStream(body: unknown): Promise<string> {
  const readable = body as Readable
  const chunks: Buffer[] = []
  for await (const chunk of readable) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk as Uint8Array))
  }
  return Buffer.concat(chunks).toString('utf8')
}

afterEach(() => {
  // each test creates isolated services
})

describe('GatewayService non-streaming', () => {
  it('authenticates AppKey, converts messages, computes cost and records logs/metrics', async () => {
    const { service, transport, logs, telemetry, sourceCalls } = await setup()
    const response = await service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }], temperature: 0.3 },
      requestId: 'req-1'
    })
    expect(response.statusCode).toBe(200)
    const body = parseBody(response)
    expect(body).toMatchObject({
      object: 'chat.completion',
      model: 'general',
      choices: [{ index: 0, message: { role: 'assistant', content: 'hello from upstream' } }]
    })
    expect(transport.calls[0]).toMatchObject({
      url: `${HTTPS}/chat/completions`,
      method: 'POST',
      headers: { authorization: 'Bearer sk-upstream-secret-0001' }
    })
    const upstreamBody = JSON.parse(String(transport.calls[0]!.body)) as Record<string, unknown>
    expect(upstreamBody).toMatchObject({ model: 'mock-model', temperature: 0.3 })
    expect(upstreamBody.messages).toEqual([{ role: 'user', content: 'hi' }])

    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({
      requestId: 'req-1',
      status: 'SUCCESS',
      clientId: 'clt_1',
      routeCode: 'general',
      providerModelId: 'pmd_1',
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      currency: 'USD',
      priced: true,
      cost: '0.00060000',
      billed: '0.00120000'
    })
    expect(JSON.stringify(logs[0])).not.toContain('sk-upstream-secret-0001')
    const metrics = await telemetry.metricsText()
    expect(metrics).toContain('nexmux_gateway_requests_total')
    expect(metrics).toContain('nexmux_gateway_tokens_total')
    expect(sourceCalls()).toBe(1)
    const snapshot = telemetry.snapshot({ streamRange: 'live' })
    expect((snapshot.summary as { requests60s: number }).requests60s).toBe(1)
  })

  it('returns OpenAI-compatible auth and validation errors without leaking secrets', async () => {
    const { service } = await setup()
    const missing = await service.handleChat({ headers: {}, body: { model: 'general', messages: [] }, requestId: 'r1' })
    expect(missing.statusCode).toBe(401)
    expect(parseBody(missing)).toMatchObject({ error: { code: 'NMX_AUTH_INVALID', type: 'authentication_error' } })
    expect('success' in parseBody(missing)).toBe(false)

    const invalidKey = await service.handleChat({
      headers: { authorization: 'Bearer wrong-key' },
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'r2'
    })
    expect(invalidKey.statusCode).toBe(401)
    expect(parseBody(invalidKey)).toMatchObject({ error: { code: 'NMX_AUTH_INVALID' } })

    const invalidBody = await service.handleChat({ headers: authHeaders, body: { model: 'general' }, requestId: 'r3' })
    expect(invalidBody.statusCode).toBe(400)
    expect(parseBody(invalidBody)).toMatchObject({ error: { code: 'NMX_INVALID_REQUEST', param: 'messages' } })

    const unknownModel = await service.handleChat({
      headers: authHeaders,
      body: { model: 'missing', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'r4'
    })
    expect(unknownModel.statusCode).toBe(404)
    expect(parseBody(unknownModel)).toMatchObject({ error: { code: 'NMX_MODEL_NOT_FOUND' } })

    const ungranted = await service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }], model_override: true },
      requestId: 'r5',
      expectedClientCode: 'other-gateway'
    })
    expect(ungranted.statusCode).toBe(403)
    expect(parseBody(ungranted)).toMatchObject({ error: { code: 'NMX_CLIENT_MISMATCH' } })
  })

  it('enforces disabled keys, clients, routes and route grants', async () => {
    const disabledKey = await setup({
      snapshot: makeSnapshot((snap) => {
        snap.appKeys.cak_1!.status = 'DISABLED'
      })
    })
    const keyResponse = await disabledKey.service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'r1'
    })
    expect(keyResponse.statusCode).toBe(403)
    expect(parseBody(keyResponse)).toMatchObject({ error: { code: 'NMX_AUTH_DISABLED' } })

    const disabledClient = await setup({
      snapshot: makeSnapshot((snap) => {
        snap.clients.clt_1!.status = 'DISABLED'
      })
    })
    const clientResponse = await disabledClient.service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'r2'
    })
    expect(clientResponse.statusCode).toBe(403)
    expect(parseBody(clientResponse)).toMatchObject({ error: { code: 'NMX_AUTH_DISABLED' } })

    const disabledRoute = await setup({
      snapshot: makeSnapshot((snap) => {
        (snap.routes.rte_1 as Record<string, unknown>).status = 'DISABLED'
      })
    })
    const routeResponse = await disabledRoute.service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'r3'
    })
    expect(routeResponse.statusCode).toBe(403)
    expect(parseBody(routeResponse)).toMatchObject({ error: { code: 'NMX_ROUTE_DISABLED' } })

    const noGrant = await setup({
      snapshot: makeSnapshot((snap) => {
        ;(snap.clients.clt_1!.config as Record<string, unknown>).routeGrants = []
      })
    })
    const grantResponse = await noGrant.service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'r4'
    })
    expect(grantResponse.statusCode).toBe(403)
    expect(parseBody(grantResponse)).toMatchObject({ error: { code: 'NMX_ROUTE_FORBIDDEN' } })
  })

  it('fails over to the next member and records attempts', async () => {
    const snapshot = makeSnapshot((snap) => {
      snap.providers.prv_2 = {
        providerId: 'prv_2',
        code: 'backup',
        name: 'Backup Provider',
        protocol: 'openai-chat',
        baseUrl: 'https://backup.local/v1',
        status: 'ENABLED',
        healthStatus: 'HEALTHY',
        available: true,
        advanced: null
      }
      snap.credentials.pcr_2 = {
        credentialId: 'pcr_2',
        providerId: 'prv_2',
        status: 'ENABLED',
        hint: null,
        secretEnvelope: cipher.encrypt('sk-backup-secret-0002').cipher,
        weight: 100,
        priority: null,
        keyVersion: 1
      }
      snap.providerModels.pmd_2 = {
        providerModelId: 'pmd_2',
        providerId: 'prv_2',
        upstreamModelId: 'backup-model',
        modelFamily: 'backup:backup-model',
        enabled: true,
        config: null,
        costPriceBookCode: 'cost-book',
        costRate: 1
      }
      ;(snap.routes.rte_1!.config as Record<string, unknown>).members = [
        { providerModelId: 'pmd_1', priority: 0, order: 0, status: 'ENABLED' },
        { providerModelId: 'pmd_2', priority: 1, order: 1, status: 'ENABLED' }
      ]
    })
    const { service, transport, logs } = await setup({
      snapshot,
      handler: async (request) => {
        if (request.url.startsWith('https://mock.local')) {
          return { statusCode: 500, body: jsonBody({ error: { message: 'boom' } }) }
        }
        return { body: jsonBody(okChat({ choices: [{ index: 0, message: { role: 'assistant', content: 'from backup' }, finish_reason: 'stop' }] })) }
      }
    })
    const response = await service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'failover-1'
    })
    expect(response.statusCode).toBe(200)
    expect(parseBody(response).choices).toEqual([
      { index: 0, message: { role: 'assistant', content: 'from backup' }, finish_reason: 'stop' }
    ])
    expect(transport.calls.map((call) => call.url)).toEqual([
      `${HTTPS}/chat/completions`,
      'https://backup.local/v1/chat/completions'
    ])
    expect(logs[0]).toMatchObject({ status: 'SUCCESS', failover: true, attempts: 2, providerId: 'prv_2' })
    const trace = logs[0]!.traceJson as { attempts: Array<{ outcome: string }> }
    expect(trace.attempts.map((attempt) => attempt.outcome)).toEqual(['error', 'success'])
  })

  it('maps timeouts and client cancellation to stable errors and logs', async () => {
    const snapshot = makeSnapshot((snap) => {
      snap.serviceSettings.requestTimeoutMs = 40
    })
    const hanging = await setup({
      snapshot,
      policyOptions: { retry: { maxAttempts: 1 } },
      handler: async (request) =>
        new Promise((_resolve, reject) => {
          request.signal?.addEventListener('abort', () => {
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          })
        })
    })
    const timeoutResponse = await hanging.service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'timeout-1'
    })
    expect(timeoutResponse.statusCode).toBe(504)
    expect(parseBody(timeoutResponse)).toMatchObject({ error: { code: 'NMX_TIMEOUT' } })
    expect(hanging.logs[0]).toMatchObject({ status: 'ERROR', errorCode: 'NMX_TIMEOUT' })

    const controller = new AbortController()
    const slowSnapshot = makeSnapshot((snap) => {
      snap.serviceSettings.requestTimeoutMs = 2000
    })
    const cancellable = await setup({
      snapshot: slowSnapshot,
      policyOptions: { retry: { maxAttempts: 1 } },
      handler: async (request) =>
        new Promise((_resolve, reject) => {
          request.signal?.addEventListener('abort', () => {
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          })
          setTimeout(() => controller.abort(), 20)
        })
    })
    const cancelled = await cancellable.service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'cancel-1',
      signal: controller.signal
    })
    expect(cancelled.statusCode).toBe(499)
    expect(parseBody(cancelled)).toMatchObject({ error: { code: 'NMX_REQUEST_CANCELLED' } })
    expect(cancellable.logs[0]).toMatchObject({ status: 'CANCELLED' })
  })

  it('applies rate limits and hard quotas before calling upstream', async () => {
    const limited = await setup({
      snapshot: makeSnapshot((snap) => {
        ;(snap.clients.clt_1!.config as Record<string, unknown>).rateLimitRules = [
          { rateLimitRuleId: 'rl_1', name: 'rpm', status: 'ENABLED', limitType: 'RPM', limitValue: 1, scope: 'CLIENT' }
        ]
      })
    })
    const first = await limited.service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'rl-1'
    })
    expect(first.statusCode).toBe(200)
    const second = await limited.service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'rl-2'
    })
    expect(second.statusCode).toBe(429)
    expect(parseBody(second)).toMatchObject({ error: { code: 'NMX_RATE_LIMITED', type: 'rate_limit_error' } })
    expect(second.headers['retry-after']).toBeTruthy()
    expect(limited.transport.calls).toHaveLength(1)

    const quota = await setup({
      snapshot: makeSnapshot((snap) => {
        ;(snap.clients.clt_1!.config as Record<string, unknown>).quotaRules = [
          { quotaRuleId: 'qr_1', name: 'tokens', status: 'ENABLED', quotaType: 'TOTAL', metric: 'TOTAL_TOKEN', limitValue: 5, mode: 'HARD' }
        ]
      })
    })
    const quotaFirst = await quota.service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'q-1'
    })
    expect(quotaFirst.statusCode).toBe(200)
    const quotaSecond = await quota.service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'q-2'
    })
    expect(quotaSecond.statusCode).toBe(429)
    expect(parseBody(quotaSecond)).toMatchObject({ error: { code: 'NMX_QUOTA_EXCEEDED' } })
    expect(quota.transport.calls).toHaveLength(1)
  })

  it('shares client rate limits across multiple AppKeys and rejects invalid/expired/disabled AppKeys', async () => {
    const secondKey = hasher.generate()
    const limited = await setup({
      snapshot: makeSnapshot((snap) => {
        ;(snap.clients.clt_1!.config as Record<string, unknown>).rateLimitRules = [
          { rateLimitRuleId: 'rl_key_shared', name: 'rpm', status: 'ENABLED', limitType: 'RPM', limitValue: 1, scope: 'CLIENT' }
        ]
        ;(snap.appKeys as Record<string, unknown>).cak_2 = {
          appKeyId: 'cak_2',
          clientId: 'clt_1',
          status: 'ACTIVE',
          secretHash: secondKey.secretHash,
          secretVersion: 1,
          expiresAt: null
        }
      })
    })
    const first = await limited.service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'multi-key-1'
    })
    expect(first.statusCode).toBe(200)
    // A second AppKey of the same client cannot bypass the client-scoped rate limit.
    const second = await limited.service.handleChat({
      headers: { authorization: `Bearer ${secondKey.plaintext}` },
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'multi-key-2'
    })
    expect(second.statusCode).toBe(429)
    expect(parseBody(second)).toMatchObject({ error: { code: 'NMX_RATE_LIMITED' } })
    expect(limited.transport.calls).toHaveLength(1)

    const authCases = await setup({
      snapshot: makeSnapshot((snap) => {
        snap.appKeys.cak_2 = {
          appKeyId: 'cak_2',
          clientId: 'clt_1',
          status: 'REVOKED',
          secretHash: secondKey.secretHash,
          secretVersion: 1,
          expiresAt: null
        }
      })
    })
    const revoked = await authCases.service.handleChat({
      headers: { authorization: `Bearer ${secondKey.plaintext}` },
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'revoked-key'
    })
    expect([401, 403]).toContain(revoked.statusCode)
    expect(parseBody(revoked)).toMatchObject({ error: { code: 'NMX_AUTH_DISABLED' } })
    const missingAuth = await authCases.service.handleChat({
      headers: {},
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'missing-auth'
    })
    expect(missingAuth.statusCode).toBe(401)
    expect(parseBody(missingAuth)).toMatchObject({ error: { code: 'NMX_AUTH_INVALID' } })
    expect(JSON.stringify(parseBody(revoked))).not.toContain(secondKey.plaintext)
    expect(JSON.stringify(parseBody(missingAuth))).not.toContain(appKey.plaintext)
  })

  it('propagates W3C trace context to upstream requests and request logs', async () => {
    const { service, transport, logs } = await setup()
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736'
    const parentSpanId = '00f067aa0ba902b7'
    const response = await service.handleChat({
      headers: { ...authHeaders, traceparent: `00-${traceId}-${parentSpanId}-01` },
      body: { model: 'general', messages: [{ role: 'user', content: 'trace me' }] },
      requestId: 'trace-req-1'
    })
    expect(response.statusCode).toBe(200)
    expect(transport.calls[0]?.headers?.traceparent).toMatch(new RegExp(`^00-${traceId}-[0-9a-f]{16}-01$`))
    expect(transport.calls[0]?.headers?.traceparent).not.toContain(parentSpanId)
    expect(logs[0]).toMatchObject({ traceId })
    expect((logs[0]?.traceJson as { traceContext?: Record<string, unknown> }).traceContext).toMatchObject({
      traceId,
      parentSpanId,
      sampled: true
    })

    // Missing/invalid traceparent generates a compatible trace id instead of failing the request.
    const generated = await service.handleChat({
      headers: { ...authHeaders, traceparent: 'invalid-header' },
      body: { model: 'general', messages: [{ role: 'user', content: 'generate trace' }] },
      requestId: 'trace-req-2'
    })
    expect(generated.statusCode).toBe(200)
    const generatedTraceId = String(logs[1]?.traceId)
    expect(generatedTraceId).toMatch(/^[0-9a-f]{32}$/)
    expect(transport.calls[1]?.headers?.traceparent).toMatch(new RegExp(`^00-${generatedTraceId}-[0-9a-f]{16}-01$`))
  })

  it('parses real Undici JSON and SSE responses without aborting the body after timeout policy return', async () => {
    const server = createServer((request, response) => {
      let body = ''
      request.on('data', (chunk) => {
        body += String(chunk)
      })
      request.on('end', () => {
        let parsed: { stream?: boolean } = {}
        try {
          parsed = JSON.parse(body) as { stream?: boolean }
        } catch {
          parsed = {}
        }
        if (parsed.stream === true) {
          response.writeHead(200, { 'content-type': 'text/event-stream' })
          response.write('data: {"id":"up","choices":[{"index":0,"delta":{"content":"streamed"}}]}\n\n')
          response.write('data: {"id":"up","choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2,"total_tokens":7}}\n\n')
          response.end('data: [DONE]\n\n')
          return
        }
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(jsonBody(okChat()))
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const previous = process.env.NEXMUX_ALLOW_PRIVATE_OUTBOUND_URLS
    process.env.NEXMUX_ALLOW_PRIVATE_OUTBOUND_URLS = 'true'
    const port = (server.address() as AddressInfo).port
    const snapshot = makeSnapshot((snap) => {
      snap.providers.prv_1!.baseUrl = `http://127.0.0.1:${port}/v1`
    })
    const manager = new SnapshotManager({ source: { get: async () => snapshot } })
    await manager.refresh()
    const transport = new UndiciTransport()
    const logs: Array<Record<string, unknown>> = []
    const service = new GatewayService({
      snapshotManager: manager,
      transport,
      cipher,
      appKeyHasher: hasher,
      requestLogWriter: (draft) => void logs.push(draft as unknown as Record<string, unknown>)
    })
    try {
      const json = await service.handleChat({
        headers: authHeaders,
        body: { model: 'general', messages: [{ role: 'user', content: 'real transport' }] },
        requestId: 'real-json-1'
      })
      expect(json.statusCode).toBe(200)
      expect(parseBody(json)).toMatchObject({ choices: [{ message: { content: 'hello from upstream' } }] })
      expect(logs[0]).toMatchObject({ status: 'SUCCESS', errorCode: null })

      const stream = await service.handleChat({
        headers: authHeaders,
        body: { model: 'general', stream: true, messages: [{ role: 'user', content: 'real stream' }] },
        requestId: 'real-stream-1'
      })
      expect(stream.statusCode).toBe(200)
      const text = await collectStream(stream.body)
      expect(text).toContain('streamed')
      expect(text).toContain('[DONE]')
      expect(logs[1]).toMatchObject({ status: 'SUCCESS', stream: true })
    } finally {
      await service.dispose()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      if (previous === undefined) delete process.env.NEXMUX_ALLOW_PRIVATE_OUTBOUND_URLS
      else process.env.NEXMUX_ALLOW_PRIVATE_OUTBOUND_URLS = previous
    }
  })

  it('maps upstream 4xx/5xx to sanitized gateway errors', async () => {
    const { service } = await setup({
      handler: async () => ({
        statusCode: 401,
        body: JSON.stringify({ error: { message: 'incorrect api key sk-upstream-secret-0001' } })
      }),
      policyOptions: { retry: { maxAttempts: 1 } }
    })
    const response = await service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'up-1'
    })
    expect(response.statusCode).toBe(502)
    const body = parseBody(response)
    expect(body).toMatchObject({ error: { code: 'NMX_UPSTREAM_ERROR', type: 'upstream_error' } })
    expect(JSON.stringify(body)).not.toContain('sk-upstream-secret-0001')
    expect(JSON.stringify(body)).not.toContain('incorrect api key')
  })
})

describe('GatewayService streaming', () => {
  it('streams OpenAI chat chunks, usage and logs completion', async () => {
    const { service, transport, logs, telemetry } = await setup({
      handler: async () => ({
        headers: { 'content-type': 'text/event-stream' },
        body: streamFrom([
          'data: {"id":"up","choices":[{"index":0,"delta":{"content":"Hel"}}]}\n\n',
          'data: {"id":"up","choices":[{"index":0,"delta":{"content":"lo"}}]}\n\n',
          'data: {"id":"up","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n',
          'data: {"id":"up","choices":[],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12}}\n\n',
          'data: [DONE]\n\n'
        ])
      })
    })
    const response = await service.handleChat({
      headers: authHeaders,
      body: { model: 'general', stream: true, messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'stream-1'
    })
    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toContain('text/event-stream')
    const text = await collectStream(response.body)
    expect(text).toContain('"content":"Hel"')
    expect(text).toContain('"content":"lo"')
    expect(text).toContain('"finish_reason":"stop"')
    expect(text).toContain('"usage"')
    expect(text.match(/\[DONE\]/g)?.length).toBe(1)
    const upstreamBody = JSON.parse(String(transport.calls[0]!.body)) as Record<string, unknown>
    expect(upstreamBody).toMatchObject({ model: 'mock-model', stream: true, stream_options: { include_usage: true } })
    expect(logs[0]).toMatchObject({
      requestId: 'stream-1',
      status: 'SUCCESS',
      stream: true,
      inputTokens: 10,
      outputTokens: 2,
      totalTokens: 12
    })
    expect(logs[0]!.ttftMs).not.toBeNull()
    expect(telemetry.recentEvents()[0]).toMatchObject({ stream: true, status: 'SUCCESS', totalTokens: 12 })
  })

  it('handles mid-stream upstream disconnects with an error frame and ERROR log', async () => {
    const { service, logs } = await setup({
      handler: async () => ({
        headers: { 'content-type': 'text/event-stream' },
        body: (async function* () {
          yield Buffer.from('data: {"id":"up","choices":[{"index":0,"delta":{"content":"partial"}}]}\n\n')
          await new Promise((resolve) => setTimeout(resolve, 5))
          throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })
        })()
      }),
      policyOptions: { retry: { maxAttempts: 1 } }
    })
    const response = await service.handleChat({
      headers: authHeaders,
      body: { model: 'general', stream: true, messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'stream-drop'
    })
    expect(response.statusCode).toBe(200)
    const text = await collectStream(response.body)
    expect(text).toContain('"partial"')
    expect(text).toContain('"error"')
    expect(text).toContain('[DONE]')
    expect(logs[0]).toMatchObject({ status: 'ERROR', errorCode: 'NMX_UPSTREAM_ERROR' })
  })

  it('returns JSON errors before SSE headers when auth or stream opening fails', async () => {
    const { service } = await setup({
      handler: async () => ({ statusCode: 503, body: JSON.stringify({ error: { message: 'bad' } }) }),
      policyOptions: { retry: { maxAttempts: 1 } }
    })
    const response = await service.handleChat({
      headers: authHeaders,
      body: { model: 'general', stream: true, messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'stream-fail'
    })
    expect(response.statusCode).toBe(502)
    expect(response.headers['content-type']).toContain('application/json')
    expect(parseBody(response)).toMatchObject({ error: { code: 'NMX_UPSTREAM_ERROR' } })
  })
})

describe('GatewayService protocol conversion and models', () => {
  it('converts responses requests to chat upstreams and serializes responses output', async () => {
    const { service, transport } = await setup()
    const response = await service.handleResponses({
      headers: authHeaders,
      body: { model: 'general', instructions: 'be brief', input: 'hello' },
      requestId: 'resp-1'
    })
    expect(response.statusCode).toBe(200)
    const upstreamBody = JSON.parse(String(transport.calls[0]!.body)) as { messages: Array<{ role: string; content: string }> }
    expect(upstreamBody.messages).toEqual([
      { role: 'system', content: 'be brief' },
      { role: 'user', content: 'hello' }
    ])
    const body = parseBody(response)
    expect(body).toMatchObject({
      object: 'response',
      model: 'general',
      status: 'completed',
      output_text: 'hello from upstream',
      usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 }
    })
  })

  it('converts chat requests to openai-responses upstreams and back', async () => {
    const snapshot = makeSnapshot((snap) => {
      snap.providers.prv_1!.protocol = 'openai-responses'
      snap.providers.prv_1!.baseUrl = 'https://responses.local/v1'
    })
    const { service, transport } = await setup({
      snapshot,
      handler: async () => ({
        body: jsonBody({
          id: 'resp_up',
          object: 'response',
          status: 'completed',
          output_text: 'responses answer',
          output: [{ type: 'message', content: [{ type: 'output_text', text: 'responses answer' }] }],
          usage: { input_tokens: 20, output_tokens: 5, total_tokens: 25 }
        })
      })
    })
    const response = await service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'question' }] },
      requestId: 'resp-conv'
    })
    expect(transport.calls[0]!.url).toBe('https://responses.local/v1/responses')
    const upstreamBody = JSON.parse(String(transport.calls[0]!.body)) as Record<string, unknown>
    expect(upstreamBody).toMatchObject({ model: 'mock-model', instructions: 'sys' })
    expect(parseBody(response)).toMatchObject({
      object: 'chat.completion',
      model: 'general',
      choices: [{ index: 0, message: { role: 'assistant', content: 'responses answer' } }]
    })
  })

  it('streams openai-responses upstream events as chat completion chunks', async () => {
    const snapshot = makeSnapshot((snap) => {
      snap.providers.prv_1!.protocol = 'openai-responses'
      snap.providers.prv_1!.baseUrl = 'https://responses.local/v1'
    })
    const { service } = await setup({
      snapshot,
      handler: async () => ({
        headers: { 'content-type': 'text/event-stream' },
        body: streamFrom([
          'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Hi"}\n\n',
          'event: response.completed\ndata: {"type":"response.completed","response":{"usage":{"input_tokens":3,"output_tokens":1,"total_tokens":4}}}\n\n'
        ])
      })
    })
    const response = await service.handleChat({
      headers: authHeaders,
      body: { model: 'general', stream: true, messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'resp-stream'
    })
    const text = await collectStream(response.body)
    expect(text).toContain('"content":"Hi"')
    expect(text).toContain('[DONE]')
  })

  it('lists granted models and enforces model list permission and client scoping', async () => {
    const { service } = await setup()
    const models = await service.handleModels({ headers: authHeaders, requestId: 'models-1' })
    expect(models.statusCode).toBe(200)
    expect(parseBody(models)).toMatchObject({
      object: 'list',
      data: [{ id: 'general', object: 'model', owned_by: 'gw-1' }]
    })

    const scoped = await service.handleModels({
      headers: authHeaders,
      requestId: 'models-2',
      expectedClientCode: 'gw-1'
    })
    expect(scoped.statusCode).toBe(200)
    const mismatch = await service.handleModels({
      headers: authHeaders,
      requestId: 'models-3',
      expectedClientCode: 'another'
    })
    expect(mismatch.statusCode).toBe(403)
    expect(parseBody(mismatch)).toMatchObject({ error: { code: 'NMX_CLIENT_MISMATCH' } })

    const denied = await setup({
      snapshot: makeSnapshot((snap) => {
        snap.clients.clt_1!.allowModelList = false
      })
    })
    const deniedResponse = await denied.service.handleModels({ headers: authHeaders, requestId: 'models-4' })
    expect(deniedResponse.statusCode).toBe(403)
    expect(parseBody(deniedResponse)).toMatchObject({ error: { code: 'NMX_MODEL_LIST_FORBIDDEN' } })
  })
})

describe('snapshots and debug channel', () => {
  it('retains the last snapshot when refresh fails and keeps hot path free of source lookups', async () => {
    const snapshot = makeSnapshot()
    let calls = 0
    let fail = false
    const manager = new SnapshotManager({
      source: {
        get: async () => {
          calls += 1
          if (fail) throw new Error('console unreachable')
          return snapshot
        }
      }
    })
    await manager.refresh()
    expect(manager.currentSnapshot()?.snapshotHash).toBe('hash-initial')
    fail = true
    await expect(manager.refresh()).rejects.toThrow('console unreachable')
    expect(manager.currentSnapshot()?.snapshotHash).toBe('hash-initial')
    const got = await manager.get()
    expect(got.snapshotHash).toBe('hash-initial')
    expect(manager.statistics.failures).toBe(1)
    expect(calls).toBe(2)
  })

  it('fetches snapshots over HTTP with ETag revalidation', async () => {
    const snapshot = makeSnapshot()
    const requests: Array<{ url: string; headers: Record<string, string> }> = []
    let mode: 'fresh' | '304' | 'error' = 'fresh'
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), headers: (init?.headers ?? {}) as Record<string, string> })
      if (mode === 'error') return new Response('nope', { status: 500 })
      if (mode === '304') return new Response(null, { status: 304, headers: { etag: `"${snapshot.snapshotHash}"` } })
      return new Response(JSON.stringify(snapshot), {
        status: 200,
        headers: { 'content-type': 'application/json', etag: `"${snapshot.snapshotHash}"` }
      })
    }) as typeof fetch
    const source = new HttpSnapshotSource({
      baseUrl: 'http://console.local',
      token: 'service-token',
      fetcher
    })
    const first = await source.get()
    expect(first.snapshotHash).toBe('hash-initial')
    expect(requests[0]).toMatchObject({
      url: 'http://console.local/api/internal/config/snapshot',
      headers: { authorization: 'Bearer service-token' }
    })
    mode = '304'
    const cached = await source.get()
    expect(cached.snapshotHash).toBe('hash-initial')
    expect(requests[1]!.headers['if-none-match']).toBe('"hash-initial"')
    mode = 'error'
    await expect(source.get()).rejects.toThrow('HTTP 500')
  })

  it('invokes upstreams through the runtime debug channel and sanitizes failures', async () => {
    const transport = new MockTransport(async () => ({ body: jsonBody(okChat()) }))
    const channel = new RuntimeDebugChannel(transport)
    const result = await channel.invoke({
      kind: 'model',
      requestId: 'dbg-1',
      modelCode: 'mock~mock-model',
      modelName: 'Mock Model',
      providerCode: 'mock',
      providerName: 'Mock Provider',
      protocol: 'openai-chat',
      baseUrl: HTTPS,
      upstreamModelId: 'mock-model',
      apiKey: 'sk-debug-secret-0001',
      text: 'ping',
      stream: false
    })
    expect(result).toMatchObject({
      reply: 'hello from upstream',
      tokensIn: 100,
      tokensOut: 50,
      status: 200,
      target: 'Mock Model · Mock Provider'
    })
    expect(transport.calls[0]!.headers?.authorization).toBe('Bearer sk-debug-secret-0001')

    const failing = new MockTransport(async () => ({
      statusCode: 401,
      body: JSON.stringify({ error: { message: 'bad key sk-debug-secret-0001' } })
    }))
    const failingChannel = new RuntimeDebugChannel(failing)
    await expect(
      failingChannel.invoke({
        kind: 'model',
        requestId: 'dbg-2',
        modelCode: 'mock~mock-model',
        modelName: 'Mock Model',
        providerCode: 'mock',
        providerName: 'Mock Provider',
        protocol: 'openai-chat',
        baseUrl: HTTPS,
        upstreamModelId: 'mock-model',
        apiKey: 'sk-debug-secret-0001',
        text: 'ping',
        stream: false
      })
    ).rejects.toSatisfy((error: unknown) => {
      const err = error as Error & { statusCode?: number }
      return err.statusCode === 401 && !err.message.includes('sk-debug-secret-0001')
    })
  })

  it('streams real upstream SSE deltas through the runtime debug channel', async () => {
    const transport = new MockTransport(async () => ({
      headers: { 'content-type': 'text/event-stream' },
      body: streamFrom([
        'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}\n\n',
        'data: [DONE]\n\n'
      ])
    }))
    const channel = new RuntimeDebugChannel(transport)
    const chunks: Array<{ delta?: string; meta?: { reply: string; tokensIn: number; tokensOut: number; status: number; requestJson?: string; target?: string } }> = []
    for await (const chunk of channel.stream({
      kind: 'model',
      requestId: 'dbg-stream-1',
      modelCode: 'mock~mock-model',
      modelName: 'Mock Model',
      providerCode: 'mock',
      providerName: 'Mock Provider',
      protocol: 'openai-chat',
      baseUrl: HTTPS,
      upstreamModelId: 'mock-model',
      apiKey: 'sk-debug-secret-0001',
      text: 'ping',
      stream: true
    })) {
      chunks.push(chunk)
    }
    expect(transport.calls[0]!.body).toContain('"stream":true')
    expect(chunks.filter((chunk) => chunk.delta !== undefined).map((chunk) => chunk.delta)).toEqual(['Hel', 'lo'])
    const meta = chunks.find((chunk) => chunk.meta !== undefined)?.meta
    expect(meta).toMatchObject({
      reply: 'Hello',
      tokensIn: 3,
      tokensOut: 2,
      status: 200,
      target: 'Mock Model · Mock Provider'
    })
    expect(meta?.requestJson).toContain('"stream":true')

    const failing = new MockTransport(async () => ({
      statusCode: 401,
      body: JSON.stringify({ error: { message: 'bad key sk-debug-secret-0001' } })
    }))
    await expect(async () => {
      for await (const _chunk of new RuntimeDebugChannel(failing).stream({
        kind: 'model',
        requestId: 'dbg-stream-2',
        modelCode: 'mock~mock-model',
        modelName: 'Mock Model',
        providerCode: 'mock',
        providerName: 'Mock Provider',
        protocol: 'openai-chat',
        baseUrl: HTTPS,
        upstreamModelId: 'mock-model',
        apiKey: 'sk-debug-secret-0001',
        text: 'ping',
        stream: true
      })) {
        void _chunk
      }
    }).rejects.toSatisfy((error: unknown) => {
      const err = error as Error & { statusCode?: number }
      return err.statusCode === 401 && !err.message.includes('sk-debug-secret-0001')
    })
  })

  it('applies gateway-level credit pricing policy overrides and multiplier', async () => {
    const snapshot = makeSnapshot((snap) => {
      const client = snap.clients.clt_1 as Record<string, unknown>
      const config = (client.config ?? {}) as Record<string, unknown>
      client.config = {
        ...config,
        billingPolicy: { sellPriceBookCode: 'sell-credit', billingMultiplier: '1.5' }
      }
      snap.priceBooks.pbr_credit = {
        priceBookId: 'pbr_credit',
        code: 'sell-credit',
        purpose: 'SELL',
        pricingUnit: 'CREDIT',
        version: 3,
        currency: 'USD',
        effectiveAt: null,
        tiers: [{ upto: null, input: '1000', output: '200', cacheRead: null, cacheWrite: null }],
        timeRules: []
      }
    })
    const { service, logs } = await setup({ snapshot })
    const response = await service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'req-credit'
    })
    expect(response.statusCode).toBe(200)
    expect(logs).toHaveLength(1)
    const log = logs[0] as Record<string, unknown>
    expect(log).toMatchObject({
      requestId: 'req-credit',
      status: 'SUCCESS',
      priced: true,
      currency: 'USD',
      cost: '0.00060000',
      billed: '0.52500000'
    })
    const detail = log.costJson as Record<string, unknown>
    expect(detail).toMatchObject({
      pricingUnit: 'CREDIT',
      billingUnit: 'CREDIT',
      billingMultiplier: '1.5',
      sellPriceBookCode: 'sell-credit',
      sellPriceVersion: 3,
      sellPriceBookSource: 'GATEWAY_POLICY',
      billed: '0.52500000',
      billedCredits: '0.52500000',
      margin: null,
      tokensPerCredit: { input: '1000', output: '200', cacheRead: null, cacheWrite: null }
    })
    const snapshotInfo = detail.pricingSnapshot as {
      sellBook: { pricingUnit: string; code: string }
    }
    expect(snapshotInfo.sellBook).toMatchObject({ pricingUnit: 'CREDIT', code: 'sell-credit' })
  })
})
