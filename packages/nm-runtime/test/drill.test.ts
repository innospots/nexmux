import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { AppKeySecretHasher, CredentialCipher, type ConfigSnapshot } from '@nexmux/nm-core'
import {
  GatewayPolicyEngine,
  GatewayService,
  RuntimeTelemetry,
  SnapshotManager,
  type UpstreamRequestOptions,
  type UpstreamTransport,
  type UpstreamTransportResponse
} from '../src/index.js'

const cipher = new CredentialCipher(Buffer.alloc(32, 13))
const hasher = new AppKeySecretHasher('drill-test-pepper-0123456789abcdef')
const appKey = hasher.generate()

function snapshot(mutate?: (snap: Record<string, unknown>) => void): ConfigSnapshot {
  const snap: Record<string, unknown> = {
    snapshotHash: 'drill-hash',
    generatedAt: new Date().toISOString(),
    providers: {
      prv_1: { providerId: 'prv_1', code: 'primary', name: 'Primary', protocol: 'openai-chat', baseUrl: 'https://primary.local/v1', status: 'ENABLED', healthStatus: 'HEALTHY', available: true, advanced: null },
      prv_2: { providerId: 'prv_2', code: 'backup', name: 'Backup', protocol: 'openai-chat', baseUrl: 'https://backup.local/v1', status: 'ENABLED', healthStatus: 'HEALTHY', available: true, advanced: null }
    },
    credentials: {
      pcr_1: { credentialId: 'pcr_1', providerId: 'prv_1', status: 'ENABLED', hint: null, secretEnvelope: cipher.encrypt('sk-primary-secret').cipher, weight: 100, priority: null, keyVersion: 1 },
      pcr_2: { credentialId: 'pcr_2', providerId: 'prv_2', status: 'ENABLED', hint: null, secretEnvelope: cipher.encrypt('sk-backup-secret').cipher, weight: 100, priority: null, keyVersion: 1 }
    },
    providerModels: {
      pmd_1: { providerModelId: 'pmd_1', providerId: 'prv_1', upstreamModelId: 'primary-model', modelFamily: 'primary:model', enabled: true, config: null, costPriceBookCode: null, costRate: null },
      pmd_2: { providerModelId: 'pmd_2', providerId: 'prv_2', upstreamModelId: 'backup-model', modelFamily: 'backup:model', enabled: true, config: null, costPriceBookCode: null, costRate: null }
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
          members: [
            { providerModelId: 'pmd_1', priority: 0, order: 0, status: 'ENABLED' },
            { providerModelId: 'pmd_2', priority: 1, order: 1, status: 'ENABLED' }
          ]
        }
      }
    },
    modelAliases: { general: 'rte_1' },
    clients: {
      clt_1: {
        clientId: 'clt_1',
        code: 'gw-drill',
        name: 'Drill Client',
        status: 'ENABLED',
        expiresAt: null,
        externalProtocols: ['openai-chat'],
        externalPath: null,
        allowModelList: true,
        config: { routeGrants: [{ routeId: 'rte_1', routeCode: 'general', enabled: true }], quotaRules: [], rateLimitRules: [] }
      }
    },
    appKeys: {
      cak_1: { appKeyId: 'cak_1', clientId: 'clt_1', status: 'ACTIVE', secretHash: appKey.secretHash, secretVersion: 1, expiresAt: null }
    },
    priceBooks: {},
    serviceSettings: { requestTimeoutMs: 2000 }
  }
  mutate?.(snap)
  return snap as unknown as ConfigSnapshot
}

function chatResponse(content: string): string {
  return JSON.stringify({
    id: 'up',
    object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 }
  })
}

async function setup(
  handler: (request: UpstreamRequestOptions, index: number) => Promise<{ statusCode?: number; body: Readable }>,
  policyOptions: ConstructorParameters<typeof GatewayPolicyEngine>[0] = {}
) {
  const snap = snapshot()
  let sourceCalls = 0
  const manager = new SnapshotManager({
    source: {
      get: async () => {
        sourceCalls += 1
        return snap
      }
    }
  })
  await manager.refresh()
  const calls: UpstreamRequestOptions[] = []
  const transport: UpstreamTransport = {
    async send(request) {
      calls.push(request)
      const response = await handler(request, calls.length)
      return {
        statusCode: response.statusCode ?? 200,
        headers: { 'content-type': 'application/json' },
        body: response.body
      } satisfies UpstreamTransportResponse
    }
  }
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
    policyOptions: { telemetry, retry: { maxAttempts: 1 }, ...policyOptions }
  })
  return { service, telemetry, logs, calls, sourceCalls: () => sourceCalls }
}

describe('gateway load and fault drill', () => {
  it('handles concurrent load with deterministic failover and zero management-source hot-path lookups', async () => {
    const { service, telemetry, logs, sourceCalls } = await setup(
      async (request) => {
        const body = JSON.parse(String(request.body)) as { model: string; messages: Array<{ content: string }> }
        const content = body.messages[0]?.content ?? ''
        if (request.url.startsWith('https://primary.local') && content.includes('failover')) {
          return { statusCode: 503, body: Readable.from([Buffer.from(JSON.stringify({ error: { message: 'overloaded' } }))]) }
        }
        const reply = request.url.startsWith('https://backup.local') ? 'backup reply' : 'primary reply'
        return { statusCode: 200, body: Readable.from([Buffer.from(chatResponse(reply))]) }
      },
      {
        queue: { concurrency: 16, maxQueue: 64, timeoutMs: 5000 },
        circuitBreaker: { minSamples: 1000, failureThreshold: 0.9 }
      }
    )
    const requests = Array.from({ length: 40 }, (_, index) => {
      const content = index % 2 === 0 ? `hello-${index}` : `failover-${index}`
      return service.handleChat({
        headers: { authorization: `Bearer ${appKey.plaintext}` },
        body: { model: 'general', messages: [{ role: 'user', content }] },
        requestId: `drill-${index}`
      })
    })
    const responses = await Promise.all(requests)
    expect(responses.every((response) => response.statusCode === 200)).toBe(true)
    const bodies = responses.map((response) => JSON.parse(String(response.body)) as { choices: Array<{ message: { content: string } }> })
    expect(bodies.filter((body) => body.choices[0]?.message.content === 'backup reply')).toHaveLength(20)
    expect(bodies.filter((body) => body.choices[0]?.message.content === 'primary reply')).toHaveLength(20)
    expect(logs).toHaveLength(40)
    expect(logs.filter((log) => log.failover === true)).toHaveLength(20)
    expect(sourceCalls()).toBe(1)
    const live = telemetry.snapshot({ streamRange: 'live' }).summary as { requests60s: number; failoverCount: number }
    expect(live.requests60s).toBe(40)
    expect(live.failoverCount).toBe(20)
    const metrics = await telemetry.metricsText()
    expect(metrics).toContain('nexmux_gateway_requests_total{route="general",protocol="openai-chat",status="SUCCESS",code="OK"} 40')
  })

  it('opens the circuit breaker under sustained failure and fast-rejects subsequent requests', async () => {
    const { service, calls, telemetry } = await setup(
      async () => ({ statusCode: 503, body: Readable.from([Buffer.from('{"error":{"message":"down"}}')]) }),
      {
        circuitBreaker: { minSamples: 2, failureThreshold: 0.5, openDurationMs: 60_000, halfOpenProbeCalls: 1, windowMs: 60_000 },
        queue: { concurrency: 4, maxQueue: 16, timeoutMs: 5000 }
      }
    )
    const first = await service.handleChat({
      headers: { authorization: `Bearer ${appKey.plaintext}` },
      body: { model: 'general', messages: [{ role: 'user', content: 'first' }] },
      requestId: 'fault-1'
    })
    expect(first.statusCode).toBe(502)
    const second = await service.handleChat({
      headers: { authorization: `Bearer ${appKey.plaintext}` },
      body: { model: 'general', messages: [{ role: 'user', content: 'second' }] },
      requestId: 'fault-2'
    })
    expect(second.statusCode).toBe(502)
    const callsAfterOpen = calls.length
    // Both members fail; after the breaker opens for each, later requests avoid upstream calls.
    for (let index = 0; index < 4; index += 1) {
      const response = await service.handleChat({
        headers: { authorization: `Bearer ${appKey.plaintext}` },
        body: { model: 'general', messages: [{ role: 'user', content: `fast-${index}` }] },
        requestId: `fault-fast-${index}`
      })
      expect([502, 503]).toContain(response.statusCode)
    }
    expect(calls.length).toBeLessThanOrEqual(callsAfterOpen + 1)
    const metrics = await telemetry.metricsText()
    expect(metrics).toContain('nexmux_gateway_circuit_state{target="pmd_1"} 1')
  })

  it('rejects excess queued requests under a concurrency fault and drains cleanly', async () => {
    const { service, telemetry, logs } = await setup(
      async (request) =>
        new Promise((_resolve, reject) => {
          request.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
        }),
      { queue: { concurrency: 1, maxQueue: 1, timeoutMs: 10_000 } }
    )
    const firstController = new AbortController()
    const secondController = new AbortController()
    const first = service.handleChat({
      headers: { authorization: `Bearer ${appKey.plaintext}` },
      body: { model: 'general', messages: [{ role: 'user', content: 'hold-1' }] },
      requestId: 'queue-1',
      signal: firstController.signal
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    const second = service.handleChat({
      headers: { authorization: `Bearer ${appKey.plaintext}` },
      body: { model: 'general', messages: [{ role: 'user', content: 'hold-2' }] },
      requestId: 'queue-2',
      signal: secondController.signal
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    const third = await service.handleChat({
      headers: { authorization: `Bearer ${appKey.plaintext}` },
      body: { model: 'general', messages: [{ role: 'user', content: 'queue-overflow' }] },
      requestId: 'queue-3'
    })
    expect(third.statusCode).toBe(429)
    expect(JSON.parse(String(third.body))).toMatchObject({ error: { code: 'NMX_QUEUE_FULL' } })
    firstController.abort()
    secondController.abort()
    const [firstResponse, secondResponse] = await Promise.all([first, second])
    expect(firstResponse.statusCode).toBe(499)
    expect(secondResponse.statusCode).toBe(499)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect((service.policy.queue as unknown as { depth: number }).depth).toBe(0)
    expect(logs.length).toBe(3)
    expect(logs.filter((log) => log.status === 'CANCELLED').length).toBeGreaterThanOrEqual(1)
    expect(await telemetry.metricsText()).toContain('nexmux_queue_rejected_total')
  })
})
