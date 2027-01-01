import { describe, expect, it } from 'vitest'
import {
  CircuitBreakerManager,
  CircuitOpenError,
  InMemoryPolicyMetrics,
  isCircuitBreakerFailure
} from '../src/index.js'

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function upstreamError(statusCode: number): Error {
  return Object.assign(new Error(`upstream ${statusCode}`), { statusCode })
}

function manager(metrics = new InMemoryPolicyMetrics()) {
  return {
    metrics,
    breaker: new CircuitBreakerManager(
      {
        windowMs: 1000,
        minSamples: 3,
        failureThreshold: 0.5,
        openDurationMs: 20,
        maxOpenDurationMs: 80,
        halfOpenProbeCalls: 2,
        maxTargets: 10
      },
      metrics
    )
  }
}

describe('CircuitBreakerManager', () => {
  it('opens after threshold, rejects fast and recovers after half-open probes', async () => {
    const { breaker, metrics } = manager()
    const events: string[] = []
    const dispose = breaker.onStateChange((target, from, to) => events.push(`${target}:${from}->${to}`))
    expect(breaker.stateOf('provider:p1')).toBe('CLOSED')

    for (let index = 0; index < 3; index += 1) {
      await expect(
        breaker.execute('provider:p1', () => {
          throw upstreamError(503)
        })
      ).rejects.toThrow('upstream 503')
    }
    expect(breaker.stateOf('provider:p1')).toBe('OPEN')

    let called = false
    await expect(
      breaker.execute('provider:p1', () => {
        called = true
        return 'ok'
      })
    ).rejects.toBeInstanceOf(CircuitOpenError)
    expect(called).toBe(false)
    await expect(breaker.execute('provider:p1', () => 'ok')).rejects.toSatisfy(
      (error) => error instanceof CircuitOpenError && error.code === 'NMX_NO_AVAILABLE_MEMBER'
    )

    await sleep(35)
    expect(await breaker.execute('provider:p1', () => 'probe-1')).toBe('probe-1')
    expect(await breaker.execute('provider:p1', () => 'probe-2')).toBe('probe-2')
    expect(breaker.stateOf('provider:p1')).toBe('CLOSED')
    expect(events).toEqual(
      expect.arrayContaining([
        'provider:p1:CLOSED->OPEN',
        'provider:p1:OPEN->HALF_OPEN',
        'provider:p1:HALF_OPEN->CLOSED'
      ])
    )
    expect(metrics.get('nexmux_circuit_breaker_transitions_total', { target: 'provider:p1', from: 'CLOSED', to: 'OPEN' })).toBe(1)
    expect(metrics.get('nexmux_circuit_breaker_rejections_total', { target: 'provider:p1' })).toBe(2)
    dispose()
  })

  it('reopens when a half-open probe fails and isolates targets', async () => {
    const { breaker } = manager()
    for (let index = 0; index < 3; index += 1) {
      await expect(breaker.execute('model:m1', () => {
        throw upstreamError(500)
      })).rejects.toThrow()
    }
    expect(breaker.stateOf('model:m1')).toBe('OPEN')
    expect(breaker.stateOf('model:m2')).toBe('CLOSED')
    expect(await breaker.execute('model:m2', () => 'other-target')).toBe('other-target')

    await sleep(35)
    await expect(
      breaker.execute('model:m1', () => {
        throw upstreamError(503)
      })
    ).rejects.toThrow()
    expect(breaker.stateOf('model:m1')).toBe('OPEN')
  })

  it('ignores non-circuit failures such as 400 client errors', async () => {
    const { breaker } = manager()
    for (let index = 0; index < 4; index += 1) {
      await expect(
        breaker.execute('provider:p2', () => {
          throw upstreamError(400)
        })
      ).rejects.toThrow()
    }
    expect(breaker.stateOf('provider:p2')).toBe('CLOSED')
    expect(isCircuitBreakerFailure(upstreamError(429))).toBe(true)
    expect(isCircuitBreakerFailure(upstreamError(422))).toBe(false)
    expect(isCircuitBreakerFailure(Object.assign(new Error('aborted'), { code: 'ABORT_ERR' }))).toBe(false)
  })
})
