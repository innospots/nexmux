import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AlertService, RequestLogService, type AlertEventModel } from '../src/index.js'
import { createTestCore, type TestCore } from './helpers.js'

let core: TestCore

beforeEach(async () => {
  core = await createTestCore()
})

afterEach(async () => {
  await core.cleanup()
})

const now = new Date('2027-01-01T12:00:00.000Z')

async function seedErrors(): Promise<void> {
  const logs = new RequestLogService(core.db)
  await logs.record({
    requestId: 'notify-ok',
    source: 'GATEWAY',
    routeCode: 'general',
    status: 'SUCCESS',
    httpStatus: 200,
    latencyMs: 100,
    requestedAt: now,
    completedAt: now
  })
  await logs.record({
    requestId: 'notify-err',
    source: 'GATEWAY',
    routeCode: 'general',
    status: 'ERROR',
    httpStatus: 502,
    latencyMs: 300,
    requestedAt: now,
    completedAt: now
  })
}

describe('AlertService notifications', () => {
  it('sends firing/resolved notifications, records notifyStateJson, deduplicates and redacts secrets', async () => {
    await seedErrors()
    const calls: Array<{ url: string; body: Record<string, unknown> }> = []
    const logs: string[] = []
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> })
      return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    const alerts = new AlertService(core.db, 'admin', {
      fetcher,
      logger: { info: (message) => logs.push(message) },
      retryBackoffMs: 0,
      sleep: async () => undefined
    })
    const rule = await alerts.createRule({
      name: 'High error rate',
      metric: 'ERROR_RATE',
      operator: 'gt',
      threshold: 40,
      windowSeconds: 300,
      severity: 'CRITICAL',
      notifyChannels: [
        { type: 'log' },
        { type: 'webhook', url: 'https://hooks.local/alert?token=secret-token', headers: { authorization: 'Bearer secret-token' } }
      ]
    })

    const firing = await alerts.evaluate(now)
    expect(firing.firing).toHaveLength(1)
    const event = firing.firing[0]!
    expect(event.notifyState).toMatchObject({
      firing: {
        phase: 'FIRING',
        status: 'SENT',
        attempts: 2,
        channels: [
          { type: 'log', target: 'log', status: 'SENT', attempts: 1 },
          { type: 'webhook', target: 'https://hooks.local/alert', status: 'SENT', attempts: 1 }
        ]
      }
    })
    expect(JSON.stringify(event.notifyState)).not.toContain('secret-token')
    expect(JSON.stringify(event.notifyState)).not.toContain('Bearer')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.body).toMatchObject({ event: 'alert.firing', phase: 'FIRING', alert: { alertEventId: event.alertEventId } })
    expect((calls[0]!.body.rule as Record<string, unknown>).name).toBe('High error rate')
    expect(logs).toHaveLength(1)
    expect(logs[0]).toContain('High error rate')
    expect(logs[0]).not.toContain('secret-token')

    // Re-evaluation while still firing deduplicates already delivered notifications.
    const again = await alerts.evaluate(now)
    expect(again.firing[0]!.alertEventId).toBe(event.alertEventId)
    expect(again.firing[0]!.notifyState).toMatchObject({ firing: { status: 'SENT', attempts: 2 } })
    expect(calls).toHaveLength(1)
    expect(logs).toHaveLength(1)

    // Recovery notification after the window clears.
    const resolved = await alerts.evaluate(new Date(now.getTime() + 301_000))
    expect(resolved.resolved).toHaveLength(1)
    const resolvedEvent = resolved.resolved[0]!
    expect(resolvedEvent).toMatchObject({ status: 'RESOLVED', alertEventId: event.alertEventId })
    expect(resolvedEvent.notifyState).toMatchObject({
      firing: { status: 'SENT', attempts: 2 },
      resolved: {
        phase: 'RESOLVED',
        status: 'SENT',
        attempts: 2,
        channels: [
          { type: 'log', status: 'SENT' },
          { type: 'webhook', status: 'SENT' }
        ]
      }
    })
    expect(calls).toHaveLength(2)
    expect(calls[1]!.body).toMatchObject({ event: 'alert.resolved', phase: 'RESOLVED', alert: { alertEventId: event.alertEventId } })
    expect(logs).toHaveLength(2)

    // Closed events are not notified again.
    await alerts.evaluate(new Date(now.getTime() + 900_000))
    expect(calls).toHaveLength(2)
    expect(logs).toHaveLength(2)
    expect(rule.alertRuleId).toBe(event.alertRuleId)
  })

  it('retries failed webhook attempts and keeps failed state for later evaluation', async () => {
    await seedErrors()
    let calls = 0
    const fetcher = (async () => {
      calls += 1
      if (calls <= 2) return new Response('unavailable', { status: 503 })
      return new Response('ok', { status: 200 })
    }) as typeof fetch
    const alerts = new AlertService(core.db, 'admin', {
      fetcher,
      logger: {},
      maxAttempts: 3,
      retryBackoffMs: 0,
      sleep: async () => undefined
    })
    const retryRule = await alerts.createRule({
      name: 'Webhook retry',
      metric: 'ERROR_RATE',
      operator: 'gt',
      threshold: 40,
      windowSeconds: 300,
      notifyChannels: [{ type: 'webhook', url: 'https://hooks.local/retry' }]
    })
    const firing = await alerts.evaluate(now)
    const event = firing.firing[0]!
    expect(calls).toBe(3)
    expect(event.notifyState).toMatchObject({ firing: { status: 'SENT', attempts: 3, channels: [{ status: 'SENT', attempts: 3 }] } })

    // Disable the first rule and verify persistent failures keep FAILED + lastError and retry next evaluation.
    await alerts.updateRule(retryRule.alertRuleId, { enabled: false })
    let failCalls = 0
    const failingFetcher = (async (input: RequestInfo | URL) => {
      failCalls += 1
      throw new Error(`connect failed for ${String(input)}`)
    }) as typeof fetch
    const failing = new AlertService(core.db, 'admin', {
      fetcher: failingFetcher,
      logger: {},
      maxAttempts: 3,
      retryBackoffMs: 0,
      sleep: async () => undefined
    })
    await failing.createRule({
      name: 'Persistent failure',
      metric: 'REQUESTS',
      operator: 'gte',
      threshold: 1,
      windowSeconds: 300,
      notifyChannels: [{ type: 'webhook', url: 'https://hooks.local/fail?token=hidden-token' }]
    })
    const failedEvent = (await failing.evaluate(now)).firing[0]!
    expect(failCalls).toBe(3)
    expect((failedEvent.notifyState as { firing: { status: string; attempts: number; lastError: string } }).firing).toMatchObject({
      status: 'FAILED',
      attempts: 3,
      lastError: 'connect failed for https://hooks.local/fail'
    })
    expect(JSON.stringify(failedEvent.notifyState)).not.toContain('hidden-token')
    const retried = (await failing.evaluate(now)).firing[0]!
    expect(failCalls).toBe(6)
    expect((retried.notifyState as { firing: { status: string; attempts: number } }).firing).toMatchObject({
      status: 'FAILED',
      attempts: 6
    })
  })

  it('supports partial channel delivery, invalid channels and webhook timeouts without throwing', async () => {
    await seedErrors()
    const logs: string[] = []
    let webhookCalls = 0
    let failWebhook = true
    const fetcher = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      webhookCalls += 1
      if (failWebhook) return new Response('broken', { status: 500 })
      expect(init?.method).toBe('POST')
      return new Response('ok', { status: 200 })
    }) as typeof fetch
    const alerts = new AlertService(core.db, 'admin', {
      fetcher,
      logger: { info: (message) => logs.push(message) },
      maxAttempts: 2,
      retryBackoffMs: 0,
      sleep: async () => undefined
    })
    const rule = await alerts.createRule({
      name: 'Partial delivery',
      metric: 'ERROR_RATE',
      operator: 'gt',
      threshold: 40,
      windowSeconds: 300,
      notifyChannels: [
        { type: 'log' },
        { type: 'webhook', url: 'https://hooks.local/broken' },
        { type: 'carrier-pigeon' },
        { type: 'webhook', url: 'ftp://invalid.local/hook' }
      ]
    })
    const first = (await alerts.evaluate(now)).firing[0]!
    expect(logs).toHaveLength(1)
    expect(webhookCalls).toBe(2)
    expect(first.notifyState).toMatchObject({
      firing: {
        status: 'PARTIAL',
        channels: [
          { type: 'log', status: 'SENT', attempts: 1 },
          { type: 'webhook', status: 'FAILED', attempts: 2 },
          { type: 'carrier-pigeon', status: 'FAILED', attempts: 2 },
          { type: 'webhook', status: 'FAILED', attempts: 2 }
        ]
      }
    })
    expect((first.notifyState as { firing: { channels: Array<{ lastError?: string }> } }).firing.channels[3]?.lastError).toContain('http(s)')

    // Next evaluation retries failed channels but does not resend the already delivered log channel.
    failWebhook = false
    const second = (await alerts.evaluate(now)).firing[0]!
    expect(logs).toHaveLength(1)
    expect(second.notifyState).toMatchObject({
      firing: {
        status: 'PARTIAL',
        channels: [
          { type: 'log', status: 'SENT', attempts: 1 },
          { type: 'webhook', status: 'SENT' },
          { type: 'carrier-pigeon', status: 'FAILED' },
          { type: 'webhook', status: 'FAILED' }
        ]
      }
    })

    // Remove unsupported channels and fix the invalid URL so only the webhook is retried.
    await alerts.updateRule(rule.alertRuleId, {
      notifyChannels: [
        { type: 'log' },
        { type: 'webhook', url: 'https://hooks.local/broken' }
      ]
    })
    const third = (await alerts.evaluate(now)).firing[0]!
    expect(third.notifyState).toMatchObject({
      firing: {
        status: 'SENT',
        channels: [
          { type: 'log', status: 'SENT', attempts: 1 },
          { type: 'webhook', status: 'SENT' }
        ]
      }
    })
    expect(logs).toHaveLength(1)

    const timeoutAlerts = new AlertService(core.db, 'admin', {
      fetcher: (async (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('request aborted')))
        })) as typeof fetch,
      logger: {},
      maxAttempts: 1,
      webhookTimeoutMs: 5
    })
    const timeoutRule = await timeoutAlerts.createRule({
      name: 'Webhook timeout',
      metric: 'REQUESTS',
      operator: 'gte',
      threshold: 1,
      windowSeconds: 300,
      notifyChannels: [{ type: 'webhook', url: 'https://hooks.local/slow' }]
    })
    const timeoutEvents = await timeoutAlerts.evaluate(now)
    const timedOut = timeoutEvents.firing.find((item) => item.alertRuleId === timeoutRule.alertRuleId) as AlertEventModel
    expect((timedOut.notifyState as { firing: { status: string; lastError: string } }).firing).toMatchObject({
      status: 'FAILED',
      lastError: 'request aborted'
    })

    // Webhook SSRF targets (metadata/private) are rejected before any network call.
    const ssrfUrls: string[] = []
    const ssrfAlerts = new AlertService(core.db, 'admin', {
      fetcher: (async (input: RequestInfo | URL) => {
        ssrfUrls.push(String(input))
        return new Response('unexpected', { status: 200 })
      }) as typeof fetch,
      logger: {},
      maxAttempts: 1,
      retryBackoffMs: 0
    })
    const ssrfRule = await ssrfAlerts.createRule({
      name: 'SSRF webhook',
      metric: 'REQUESTS',
      operator: 'gte',
      threshold: 1,
      windowSeconds: 300,
      notifyChannels: [{ type: 'webhook', url: 'http://169.254.169.254/latest/meta-data' }]
    })
    const ssrfEvents = await ssrfAlerts.evaluate(now)
    const ssrfEvent = ssrfEvents.firing.find((item) => item.alertRuleId === ssrfRule.alertRuleId) as AlertEventModel
    expect(ssrfUrls.some((url) => url.includes('169.254.169.254'))).toBe(false)
    expect((ssrfEvent.notifyState as { firing: { status: string; lastError: string } }).firing).toMatchObject({ status: 'FAILED' })
    expect((ssrfEvent.notifyState as { firing: { lastError: string } }).firing.lastError).toContain('Blocked outbound URL')
  })
})
