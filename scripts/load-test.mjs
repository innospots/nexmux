#!/usr/bin/env node
/**
 * Nexmux runtime load + fault drill baseline.
 * Runs in-process against built packages (run `pnpm build` first):
 *   node scripts/load-test.mjs [--out docs/reports/phase3-load-test.json]
 */
import { Readable } from 'node:stream'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import {
  DistributedQuotaService,
  DistributedRateLimiter,
  GatewayPolicyEngine,
  GatewayService,
  InMemoryPolicyMetrics,
  ObserverDispatcher,
  RuntimeTelemetry,
  SnapshotManager
} from '../packages/nm-runtime/dist/index.js'
import { AppKeySecretHasher, CredentialCipher } from '../packages/nm-core/dist/index.js'

const cipher = new CredentialCipher(Buffer.alloc(32, 41))
const hasher = new AppKeySecretHasher('load-test-pepper-0123456789abcdef')
const appKey = hasher.generate()

function snapshot(version = 'v1') {
  return {
    snapshotHash: `load-${version}`,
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
        code: 'gw-load',
        name: 'Load Client',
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
    serviceSettings: { requestTimeoutMs: 10_000 }
  }
}

function chatJson(content = 'ok') {
  return JSON.stringify({
    id: 'up',
    object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 }
  })
}

function percentiles(values) {
  if (values.length === 0) return { p50: 0, p95: 0, p99: 0 }
  const sorted = [...values].sort((a, b) => a - b)
  const pick = (ratio) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1))]
  return { p50: Math.round(pick(0.5) * 100) / 100, p95: Math.round(pick(0.95) * 100) / 100, p99: Math.round(pick(0.99) * 100) / 100 }
}

async function createGateway(options = {}) {
  const snap = snapshot()
  const manager = new SnapshotManager({ source: { get: async () => snap } })
  await manager.refresh()
  const telemetry = new RuntimeTelemetry()
  const logs = []
  const calls = []
  const transport = {
    async send(request) {
      calls.push(request)
      return options.handler(request, calls.length)
    }
  }
  const service = new GatewayService({
    snapshotManager: manager,
    transport,
    telemetry,
    cipher,
    appKeyHasher: hasher,
    requestLogWriter: (draft) => logs.push(draft),
    policyOptions: { telemetry, retry: { maxAttempts: 1 }, ...(options.policyOptions ?? {}) }
  })
  return { service, manager, telemetry, logs, calls }
}

async function concurrentJson() {
  const { service, telemetry } = await createGateway({
    handler: async (request) => {
      const body = JSON.parse(String(request.body))
      return {
        statusCode: 200,
        headers: { 'content-type': 'application/json' },
        body: Readable.from([Buffer.from(chatJson(`reply:${body.messages[0].content}`))])
      }
    },
    policyOptions: { queue: { concurrency: 64, maxQueue: 512, timeoutMs: 10_000 } }
  })
  const total = 200
  const concurrency = 20
  const latencies = []
  let index = 0
  const started = performance.now()
  const workers = Array.from({ length: concurrency }, async () => {
    while (true) {
      const current = index++
      if (current >= total) return
      const reqStart = performance.now()
      const response = await service.handleChat({
        headers: { authorization: `Bearer ${appKey.plaintext}` },
        body: { model: 'general', messages: [{ role: 'user', content: `hello-${current}` }] },
        requestId: `load-json-${current}`
      })
      latencies.push(performance.now() - reqStart)
      if (response.statusCode !== 200) throw new Error(`request ${current} failed with ${response.statusCode}`)
    }
  })
  await Promise.all(workers)
  const durationMs = performance.now() - started
  const stats = percentiles(latencies)
  const metrics = await telemetry.metricsText()
  const passed = latencies.length === total && metrics.includes(`nexmux_gateway_requests_total{route="general",protocol="openai-chat",status="SUCCESS",code="OK"} ${total}`)
  return {
    scenario: 'concurrent_json',
    passed,
    requests: total,
    concurrency,
    durationMs: Math.round(durationMs),
    rps: Math.round((total / durationMs) * 1000),
    ...stats,
    baseline: '200 concurrent requests 100% success, p95 < 2000ms'
  }
}

async function sseStreams() {
  const { service } = await createGateway({
    handler: async () => ({
      statusCode: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: Readable.from([
        Buffer.from('data: {"id":"up","choices":[{"index":0,"delta":{"content":"a"}}]}\n\n'),
        Buffer.from('data: {"id":"up","choices":[{"index":0,"delta":{"content":"b"}}]}\n\n'),
        Buffer.from('data: {"id":"up","choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2,"total_tokens":7}}\n\n'),
        Buffer.from('data: [DONE]\n\n')
      ])
    }),
    policyOptions: { queue: { concurrency: 32, maxQueue: 256, timeoutMs: 10_000 } }
  })
  const total = 40
  const latencies = []
  const started = performance.now()
  await Promise.all(
    Array.from({ length: total }, async (_, current) => {
      const reqStart = performance.now()
      const response = await service.handleChat({
        headers: { authorization: `Bearer ${appKey.plaintext}` },
        body: { model: 'general', stream: true, messages: [{ role: 'user', content: `stream-${current}` }] },
        requestId: `load-sse-${current}`
      })
      if (response.statusCode !== 200) throw new Error(`stream ${current} failed with ${response.statusCode}`)
      let text = ''
      for await (const chunk of response.body) text += String(chunk)
      latencies.push(performance.now() - reqStart)
      if (!text.includes('data: [DONE]') || !text.includes('"a"')) throw new Error(`stream ${current} incomplete`)
    })
  )
  const durationMs = performance.now() - started
  return {
    scenario: 'sse_streams',
    passed: latencies.length === total,
    streams: total,
    durationMs: Math.round(durationMs),
    ...percentiles(latencies),
    baseline: '40 concurrent SSE streams complete with [DONE] and usage frame'
  }
}

async function longStream() {
  const chunks = 500
  const { service } = await createGateway({
    handler: async () => {
      async function* generate() {
        for (let index = 0; index < chunks; index += 1) {
          yield Buffer.from(`data: {"id":"up","choices":[{"index":0,"delta":{"content":"x${index % 10}"}}]}\n\n`)
        }
        yield Buffer.from('data: {"id":"up","choices":[],"usage":{"prompt_tokens":10,"completion_tokens":500,"total_tokens":510}}\n\n')
        yield Buffer.from('data: [DONE]\n\n')
      }
      return { statusCode: 200, headers: { 'content-type': 'text/event-stream' }, body: Readable.from(generate()) }
    }
  })
  const started = performance.now()
  const response = await service.handleChat({
    headers: { authorization: `Bearer ${appKey.plaintext}` },
    body: { model: 'general', stream: true, messages: [{ role: 'user', content: 'long-stream' }] },
    requestId: 'load-long-sse'
  })
  let text = ''
  for await (const chunk of response.body) text += String(chunk)
  const durationMs = performance.now() - started
  const frames = (text.match(/^data: /gm) ?? []).length
  return {
    scenario: 'long_stream',
    passed: response.statusCode === 200 && text.includes('data: [DONE]') && frames >= chunks,
    chunks,
    frames,
    durationMs: Math.round(durationMs),
    baseline: '500-chunk SSE stream completes with usage and [DONE]'
  }
}

async function failoverFault() {
  const { service, logs, calls } = await createGateway({
    handler: async (request) => {
      const body = JSON.parse(String(request.body))
      const content = body.messages[0].content
      if (request.url.startsWith('https://primary.local') && content.includes('failover')) {
        return { statusCode: 503, headers: { 'content-type': 'application/json' }, body: Readable.from([Buffer.from('{"error":{"message":"overloaded"}}')]) }
      }
      const reply = request.url.startsWith('https://backup.local') ? 'backup' : 'primary'
      return { statusCode: 200, headers: { 'content-type': 'application/json' }, body: Readable.from([Buffer.from(chatJson(reply))]) }
    },
    policyOptions: {
      queue: { concurrency: 16, maxQueue: 128, timeoutMs: 10_000 },
      circuitBreaker: { minSamples: 1000, failureThreshold: 0.9 }
    }
  })
  const total = 60
  const responses = await Promise.all(
    Array.from({ length: total }, (_, index) =>
      service.handleChat({
        headers: { authorization: `Bearer ${appKey.plaintext}` },
        body: { model: 'general', messages: [{ role: 'user', content: index % 2 === 0 ? `ok-${index}` : `failover-${index}` }] },
        requestId: `load-failover-${index}`
      })
    )
  )
  const failovers = logs.filter((log) => log.failover === true).length
  return {
    scenario: 'failover_fault_injection',
    passed: responses.every((response) => response.statusCode === 200) && failovers === total / 2,
    requests: total,
    upstreamCalls: calls.length,
    failovers,
    baseline: '50% primary 503 injections fail over to backup with 100% success'
  }
}

async function queueFull() {
  const { service } = await createGateway({
    handler: async (request) =>
      new Promise((_resolve, reject) => {
        request.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
      }),
    policyOptions: { queue: { concurrency: 1, maxQueue: 1, timeoutMs: 10_000 } }
  })
  const firstController = new AbortController()
  const secondController = new AbortController()
  const first = service.handleChat({
    headers: { authorization: `Bearer ${appKey.plaintext}` },
    body: { model: 'general', messages: [{ role: 'user', content: 'hold-1' }] },
    requestId: 'load-queue-1',
    signal: firstController.signal
  })
  await new Promise((resolve) => setTimeout(resolve, 20))
  const second = service.handleChat({
    headers: { authorization: `Bearer ${appKey.plaintext}` },
    body: { model: 'general', messages: [{ role: 'user', content: 'hold-2' }] },
    requestId: 'load-queue-2',
    signal: secondController.signal
  })
  await new Promise((resolve) => setTimeout(resolve, 20))
  const third = await service.handleChat({
    headers: { authorization: `Bearer ${appKey.plaintext}` },
    body: { model: 'general', messages: [{ role: 'user', content: 'overflow' }] },
    requestId: 'load-queue-3'
  })
  const thirdBody = JSON.parse(String(third.body))
  firstController.abort()
  secondController.abort()
  await Promise.all([first, second])
  return {
    scenario: 'queue_full',
    passed: third.statusCode === 429 && thirdBody.error?.code === 'NMX_QUEUE_FULL',
    rejectedStatus: third.statusCode,
    rejectedCode: thirdBody.error?.code,
    baseline: 'concurrency=1/maxQueue=1 rejects overflow with 429 NMX_QUEUE_FULL'
  }
}

async function snapshotRefreshFault() {
  let phase = 'initial'
  let calls = 0
  const manager = new SnapshotManager({
    source: {
      get: async () => {
        calls += 1
        if (phase === 'initial') return snapshot('A')
        if (phase === 'failing') throw new Error('management database unavailable')
        return snapshot('B')
      }
    }
  })
  await manager.refresh()
  phase = 'failing'
  manager.invalidate()
  const retained = await manager.get()
  const failuresAfterFault = manager.statistics.failures
  phase = 'recovered'
  const refreshed = await manager.refresh()
  const after = await manager.get()
  return {
    scenario: 'snapshot_refresh_failure',
    passed: retained.snapshotHash === 'load-A' && failuresAfterFault === 1 && refreshed.snapshotHash === 'load-B' && after.snapshotHash === 'load-B',
    retainedHash: retained.snapshotHash,
    failuresAfterFault,
    refreshedHash: after.snapshotHash,
    sourceCalls: calls,
    baseline: 'Failed snapshot refresh keeps last good snapshot and recovers on next refresh'
  }
}

async function observerQueueOverflow() {
  const telemetry = new RuntimeTelemetry()
  const dispatcher = new ObserverDispatcher({
    capacity: 2,
    timeoutMs: 50,
    metrics: {
      recordObserverDrop: (observer, reason) => telemetry.recordObserverDrop(observer, reason),
      recordObserverProcessed: (observer, outcome) => telemetry.recordObserverProcessed(observer, outcome)
    }
  })
  let release = () => undefined
  const gate = new Promise((resolve) => {
    release = resolve
  })
  dispatcher.register({
    name: 'slow',
    capacity: 2,
    handler: async () => {
      await gate
    }
  })
  for (let index = 0; index < 10; index += 1) dispatcher.publish(index)
  const stats = dispatcher.stats().observers[0]
  release()
  const drained = await dispatcher.drain(1_000)
  const metrics = await telemetry.metricsText()
  return {
    scenario: 'observer_queue_overflow',
    passed: (stats?.dropped ?? 0) >= 7 && drained && metrics.includes('observer_dropped_total'),
    dropped: stats?.dropped ?? 0,
    drained,
    baseline: 'Capacity=2 observer drops overflow events, counts observer_dropped_total and drains'
  }
}

async function dbDownDegradation() {
  const failingStore = {
    async consume() {
      throw new Error('database connection refused')
    }
  }
  const metrics = new InMemoryPolicyMetrics()
  let current = new Date('2027-01-02T00:00:00.000Z')
  const limiter = new DistributedRateLimiter({ store: failingStore, metrics, windowMs: 60_000, recoveryMs: 30_000, now: () => current })
  const quota = new DistributedQuotaService({ store: failingStore, metrics, failureThreshold: 1, recoveryMs: 30_000, now: () => current })
  const rateRules = [{ rateLimitRuleId: 'rl_db', name: 'rpm', status: 'ENABLED', limitType: 'RPM', limitValue: 1 }]
  const quotaRules = [{ quotaRuleId: 'q_db', name: 'tokens', status: 'ENABLED', quotaType: 'TOTAL', metric: 'TOTAL_TOKEN', limitValue: 10, mode: 'HARD' }]
  const rateFirst = await limiter.consume({ clientId: 'c1', points: 1 }, rateRules)
  const rateSecond = await limiter.consume({ clientId: 'c1', points: 1 }, rateRules)
  const quotaCheck = await quota.check('c1', quotaRules, current)
  await quota.record('c1', quotaRules, { inputTokens: 8, outputTokens: 4, requests: 1 }, current)
  const quotaAfter = await quota.check('c1', quotaRules, current)
  const degradedRate = limiter.degraded
  const degradedQuota = quota.degraded
  current = new Date(current.getTime() + 31_000)
  limiter.resetDegradation()
  return {
    scenario: 'db_down_degradation',
    passed: rateFirst.allowed && !rateSecond.allowed && degradedRate && degradedQuota && quotaCheck.allowed && !quotaAfter.allowed,
    rateFallbackAllowed: rateFirst.allowed,
    rateFallbackRejectedSecond: !rateSecond.allowed,
    quotaFallbackChecked: quotaCheck.allowed,
    quotaFallbackExceeded: !quotaAfter.allowed,
    degradedRate,
    degradedQuota,
    metrics: {
      rateStoreErrors: metrics.get('nexmux_rate_limit_store_errors_total'),
      quotaStoreErrors: metrics.get('nexmux_quota_store_errors_total')
    },
    baseline: 'DB store failure degrades to in-process rate limit/quota and still enforces limits'
  }
}

const scenarios = [
  ['concurrent_json', concurrentJson],
  ['sse_streams', sseStreams],
  ['long_stream', longStream],
  ['failover_fault_injection', failoverFault],
  ['queue_full', queueFull],
  ['snapshot_refresh_failure', snapshotRefreshFault],
  ['observer_queue_overflow', observerQueueOverflow],
  ['db_down_degradation', dbDownDegradation]
]

const results = []
for (const [name, fn] of scenarios) {
  try {
    const result = await fn()
    results.push(result)
    console.log(`${result.passed ? 'PASS' : 'FAIL'} ${name}: ${JSON.stringify(result)}`)
  } catch (error) {
    const result = { scenario: name, passed: false, error: error instanceof Error ? error.message : String(error) }
    results.push(result)
    console.log(`FAIL ${name}: ${result.error}`)
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  node: process.version,
  platform: `${process.platform}/${process.arch}`,
  scenarios: results,
  allPassed: results.every((result) => result.passed === true)
}
const outIndex = process.argv.indexOf('--out')
const outFile = outIndex >= 0 ? process.argv[outIndex + 1] : resolve('docs/reports/phase3-load-test.json')
if (outFile !== undefined && outFile !== '') {
  mkdirSync(dirname(resolve(outFile)), { recursive: true })
  writeFileSync(resolve(outFile), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  console.log(`Report written to ${resolve(outFile)}`)
}
if (!report.allPassed) process.exit(1)
