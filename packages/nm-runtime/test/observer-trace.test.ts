import { describe, expect, it } from 'vitest'
import {
  ObserverDispatcher,
  RuntimeTelemetry,
  childTraceparent,
  parseTraceparent,
  resolveTraceContext,
  type GatewayTelemetryEvent
} from '../src/index.js'

function telemetryEvent(index: number): GatewayTelemetryEvent {
  return {
    at: Date.now(),
    requestId: `req-${index}`,
    routeCode: 'general',
    routeName: 'General',
    clientCode: 'gw-1',
    modelName: 'GPT-6',
    providerName: 'OpenAI',
    providerCode: 'openai',
    protocol: 'openai-chat',
    stream: false,
    status: 'SUCCESS',
    httpStatus: 200,
    latencyMs: 100,
    ttftMs: 20,
    failover: false,
    attempts: 1,
    inputTokens: 10,
    outputTokens: 5,
    totalTokens: 15,
    currency: 'USD',
    cost: '0.001',
    outcome: 'success',
    summary: 'ok'
  }
}

describe('ObserverDispatcher', () => {
  it('drops events when the per-observer queue is full and isolates slow/failing observers', async () => {
    const telemetry = new RuntimeTelemetry()
    const dispatcher = new ObserverDispatcher<number>({
      capacity: 2,
      timeoutMs: 30,
      metrics: {
        recordObserverDrop: (observer, reason) => telemetry.recordObserverDrop(observer, reason),
        recordObserverProcessed: (observer, outcome) => telemetry.recordObserverProcessed(observer, outcome)
      }
    })
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const received: number[] = []
    dispatcher.register({
      name: 'slow',
      capacity: 2,
      handler: async (event) => {
        await gate
        received.push(event)
      }
    })
    dispatcher.register({
      name: 'broken',
      capacity: 10,
      timeoutMs: 10,
      handler: () => {
        throw new Error('observer failure')
      }
    })
    dispatcher.register({ name: 'timeout', capacity: 10, timeoutMs: 10, handler: () => new Promise(() => undefined) })
    const healthy: number[] = []
    dispatcher.register({ name: 'healthy', capacity: 10, handler: (event) => void healthy.push(event) })

    for (let index = 0; index < 6; index += 1) dispatcher.publish(index)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(healthy).toEqual([0, 1, 2, 3, 4, 5])
    expect(dispatcher.stats().observers.find((item) => item.name === 'slow')).toMatchObject({ dropped: 3, capacity: 2 })
    release()
    expect(await dispatcher.drain(1_000)).toBe(true)
    expect(received).toEqual([0, 1, 2])
    const metrics = await telemetry.metricsText()
    expect(metrics).toContain('observer_dropped_total')
    expect(metrics).toMatch(/observer_dropped_total\{observer="slow",reason="queue_full"\} 3/)
    expect(metrics).toMatch(/observer_dropped_total\{observer="broken",reason="error"\} \d+/)
    expect(metrics).toMatch(/observer_dropped_total\{observer="timeout",reason="timeout"\} \d+/)
    expect(metrics).toMatch(/observer_processed_total\{observer="healthy",outcome="success"\} 6/)
    expect(metrics).not.toContain('observer failure')
  })

  it('drains in-flight handlers on graceful shutdown and counts disposed queued events', async () => {
    const telemetry = new RuntimeTelemetry()
    const dispatcher = new ObserverDispatcher<number>({
      capacity: 10,
      metrics: { recordObserverDrop: (observer, reason) => telemetry.recordObserverDrop(observer, reason) }
    })
    let release: () => void = () => undefined
    let started = false
    let calls = 0
    dispatcher.register({
      name: 'drainable',
      handler: async () => {
        calls += 1
        if (calls === 1) {
          started = true
          await new Promise<void>((resolve) => {
            release = resolve
          })
        }
      }
    })
    dispatcher.publish(1)
    dispatcher.publish(2)
    dispatcher.publish(3)
    expect(started).toBe(true)
    // Graceful drain waits for the in-flight handler; it does not resolve before release.
    let drained = false
    const drainPromise = dispatcher.drain(1_000).then((value) => {
      drained = value
      return value
    })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(drained).toBe(false)
    release()
    expect(await drainPromise).toBe(true)
    expect(dispatcher.pending()).toBe(0)

    const second = new ObserverDispatcher<number>({ capacity: 10 })
    let releaseSecond: () => void = () => undefined
    second.register({
      name: 'blocked',
      handler: async () => {
        await new Promise<void>((resolve) => {
          releaseSecond = resolve
        })
      }
    })
    second.publish(1)
    second.publish(2)
    second.publish(3)
    const disposePromise = second.dispose(1_000)
    releaseSecond()
    expect(await disposePromise).toBe(true)
    expect(second.stats().observers[0]).toMatchObject({ dropped: 2, queued: 0 })

    // Gateway event sink publishes into the bounded dispatcher.
    const sinkDispatcher = new ObserverDispatcher<GatewayTelemetryEvent>({ capacity: 1, timeoutMs: 20 })
    sinkDispatcher.register({ name: 'slow-sink', capacity: 1, handler: () => new Promise(() => undefined) })
    telemetry.setObserverSink((event) => sinkDispatcher.publish(event))
    for (let index = 0; index < 5; index += 1) telemetry.record(telemetryEvent(index))
    expect(sinkDispatcher.stats().observers[0]?.dropped).toBeGreaterThanOrEqual(3)
    await telemetry.metricsText().then((text) => expect(text).toContain('observer_dropped_total'))
  })
})

describe('W3C trace context compatibility', () => {
  it('parses valid traceparent headers and rejects malformed/zero identifiers', () => {
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736'
    const spanId = '00f067aa0ba902b7'
    expect(parseTraceparent(`00-${traceId}-${spanId}-01`)).toMatchObject({ traceId, parentSpanId: spanId, sampled: true })
    expect(parseTraceparent(`00-${traceId}-${spanId}-00`)).toMatchObject({ traceId, sampled: false })
    expect(parseTraceparent('bad')).toBeNull()
    expect(parseTraceparent(`00-${'0'.repeat(32)}-${spanId}-01`)).toBeNull()
    expect(parseTraceparent(`00-${traceId}-${'0'.repeat(16)}-01`)).toBeNull()
    expect(parseTraceparent(`01-${traceId}-${spanId}-01`)).toBeNull()
  })

  it('propagates inbound trace ids to a new span and generates compatible context when missing', () => {
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736'
    const parentSpanId = '00f067aa0ba902b7'
    const context = resolveTraceContext({ traceparent: `00-${traceId}-${parentSpanId}-01` })
    expect(context).toMatchObject({ traceId, parentSpanId, sampled: true, generated: false })
    expect(context.spanId).toMatch(/^[0-9a-f]{16}$/)
    expect(context.spanId).not.toBe(parentSpanId)
    expect(context.traceparent).toBe(`00-${traceId}-${context.spanId}-01`)
    const child = childTraceparent(context)
    expect(child).toMatch(new RegExp(`^00-${traceId}-[0-9a-f]{16}-01$`))
    expect(child).not.toBe(context.traceparent)

    const generated = resolveTraceContext({})
    expect(generated).toMatchObject({ generated: true, sampled: true, parentSpanId: null })
    expect(generated.traceId).toMatch(/^[0-9a-f]{32}$/)
    expect(generated.traceId).not.toBe('0'.repeat(32))
    expect(generated.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/)
  })
})
