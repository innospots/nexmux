import { describe, expect, it } from 'vitest'
import {
  ConcurrencyQueueService,
  InMemoryPolicyMetrics,
  QueueFullError,
  QueueTimeoutError,
  QuotaService,
  type QuotaRule
} from '../src/index.js'

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('QuotaService', () => {
  const hardRule: QuotaRule = {
    quotaRuleId: 'q-total',
    name: 'total tokens',
    status: 'ENABLED',
    quotaType: 'TOTAL',
    metric: 'TOTAL_TOKEN',
    limitValue: 100,
    mode: 'HARD'
  }

  it('rejects HARD quota violations and records usage by metric', () => {
    const metrics = new InMemoryPolicyMetrics()
    const quota = new QuotaService(metrics)
    expect(quota.check('c1', [hardRule]).allowed).toBe(true)
    quota.record('c1', [hardRule], { inputTokens: 80, outputTokens: 30 })
    expect(quota.used('c1', hardRule)).toBe('110')
    const denied = quota.check('c1', [hardRule])
    expect(denied).toMatchObject({
      allowed: false,
      code: 'NMX_QUOTA_EXCEEDED',
      ruleId: 'q-total',
      mode: 'HARD'
    })
    expect(metrics.get('nexmux_quota_exceeded_total', { rule: 'q-total', metric: 'TOTAL_TOKEN' })).toBe(1)
    expect(quota.check('c2', [hardRule]).allowed).toBe(true)
  })

  it('allows SOFT over-limit with warnings and isolates period windows', () => {
    const quota = new QuotaService()
    const soft: QuotaRule = {
      quotaRuleId: 'q-soft',
      name: 'soft day',
      quotaType: 'PERIOD',
      metric: 'REQUEST',
      limitValue: 1,
      cycle: 'day',
      mode: 'SOFT'
    }
    const day1 = new Date('2027-01-01T10:00:00Z')
    const day2 = new Date('2027-01-02T10:00:00Z')
    quota.record('c1', [soft], { requests: 1 }, day1)
    const decision = quota.check('c1', [soft], day1)
    expect(decision.allowed).toBe(true)
    expect(decision.warnings).toEqual([{ ruleId: 'q-soft', ruleName: 'soft day', mode: 'SOFT' }])
    expect(quota.check('c1', [soft], day2).warnings).toEqual([])

    const requestRule: QuotaRule = {
      quotaRuleId: 'q-req',
      name: 'hard request',
      quotaType: 'TOTAL',
      metric: 'REQUEST',
      limitValue: 2,
      mode: 'HARD'
    }
    quota.record('c2', [requestRule], { requests: 1 })
    expect(quota.check('c2', [requestRule]).allowed).toBe(true)
    quota.record('c2', [requestRule], { requests: 1 })
    expect(quota.check('c2', [requestRule]).allowed).toBe(false)
  })
})

describe('ConcurrencyQueueService', () => {
  it('enforces concurrency, max queue length and drains without leaks', async () => {
    const metrics = new InMemoryPolicyMetrics()
    const queue = new ConcurrencyQueueService({ concurrency: 2, maxQueue: 1 }, metrics)
    const gates = [deferred(), deferred(), deferred()]
    const started: number[] = []
    const runTask = (index: number) =>
      queue.run('provider:p1', async () => {
        started.push(index)
        await gates[index]!.promise
        return index
      })
    const p1 = runTask(0)
    const p2 = runTask(1)
    const p3 = runTask(2)
    await sleep(5)
    expect(started).toEqual([0, 1])
    expect(queue.queueDepth('provider:p1')).toBe(3)
    await expect(queue.run('provider:p1', () => 'rejected')).rejects.toSatisfy(
      (error) => error instanceof QueueFullError && error.code === 'NMX_QUEUE_FULL'
    )
    expect(metrics.get('nexmux_queue_rejected_total', { group: 'provider:p1', reason: 'queue_full' })).toBe(1)
    gates[0]!.resolve()
    expect(await p1).toBe(0)
    await sleep(5)
    expect(started).toEqual([0, 1, 2])
    gates[1]!.resolve()
    gates[2]!.resolve()
    expect(await p2).toBe(1)
    expect(await p3).toBe(2)
    expect(queue.queueDepth('provider:p1')).toBe(0)
    queue.dispose()
  })

  it('times out waiting tasks and records a timeout rejection', async () => {
    const metrics = new InMemoryPolicyMetrics()
    const queue = new ConcurrencyQueueService({ concurrency: 1, timeoutMs: 15 }, metrics)
    const blocker = deferred()
    const running = queue.run('p1', () => blocker.promise, { timeoutMs: 1000 })
    await sleep(2)
    await expect(queue.run('p1', () => 'never')).rejects.toSatisfy(
      (error) => error instanceof QueueTimeoutError && error.code === 'NMX_TIMEOUT'
    )
    expect(metrics.get('nexmux_queue_rejected_total', { group: 'p1', reason: 'timeout' })).toBe(1)
    blocker.resolve()
    await running
    expect(queue.queueDepth('p1')).toBe(0)
    queue.dispose()
  })
})
