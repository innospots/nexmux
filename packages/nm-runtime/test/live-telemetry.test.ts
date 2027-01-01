import { describe, expect, it } from 'vitest'
import { RuntimeTelemetry, type GatewayTelemetryEvent } from '../src/index.js'

function event(at: number, latencyMs: number, overrides: Partial<GatewayTelemetryEvent> = {}): GatewayTelemetryEvent {
  return {
    at,
    requestId: `req-${at}-${latencyMs}`,
    routeCode: 'general',
    routeName: '通用',
    clientCode: 'gw-1',
    modelName: 'GPT-6',
    providerName: 'OpenAI',
    providerCode: 'openai',
    protocol: 'openai-chat',
    stream: false,
    status: 'SUCCESS',
    httpStatus: 200,
    latencyMs,
    ttftMs: 10,
    failover: false,
    attempts: 1,
    inputTokens: 10,
    outputTokens: 5,
    totalTokens: 15,
    currency: 'USD',
    cost: '0.001',
    outcome: 'success',
    summary: 'ok',
    ...overrides
  }
}

describe('RuntimeTelemetry live latency histograms', () => {
  it('exposes p50/p95/p99 and minute histograms computed with HdrHistogram', () => {
    const telemetry = new RuntimeTelemetry()
    const now = Date.now()
    for (let value = 1; value <= 100; value += 1) {
      telemetry.record(event(now - 1_000, value))
    }
    const snapshot = telemetry.snapshot({ streamRange: 'live' }) as {
      summary: { requests60s: number; p50LatencyText: string; p95LatencyText: string; p99LatencyText: string }
      routes: Array<{ code: string; p50LatencyText: string; p95LatencyText: string; p99LatencyText: string }>
      histogram: {
        windowSeconds: number
        samples: number
        p50Ms: number
        p95Ms: number
        p99Ms: number
        minutes: Array<{ samples: number; p95Ms: number }>
      }
    }
    expect(snapshot.summary.requests60s).toBe(100)
    expect(snapshot.summary.p50LatencyText).toMatch(/^(49|50|51)ms$/)
    expect(snapshot.summary.p95LatencyText).toBe('95ms')
    expect(snapshot.summary.p99LatencyText).toBe('99ms')
    const route = snapshot.routes.find((item) => item.code === 'general')
    expect(route).toMatchObject({ p95LatencyText: '95ms', p99LatencyText: '99ms' })
    expect(route?.p50LatencyText).toMatch(/^(49|50|51)ms$/)
    expect(snapshot.histogram).toMatchObject({ windowSeconds: 60, samples: 100, p95Ms: 95, p99Ms: 99 })
    expect(snapshot.histogram.minutes).toHaveLength(2)
    expect(snapshot.histogram.minutes.at(-1)).toMatchObject({ samples: 100, p95Ms: 95 })

    telemetry.reset()
    const empty = telemetry.snapshot({ streamRange: 'live' }) as {
      summary: { requests60s: number; p50LatencyText: string; p95LatencyText: string }
      histogram: { samples: number; minutes: Array<{ samples: number }> }
    }
    expect(empty.summary).toMatchObject({ requests60s: 0, p50LatencyText: '—', p95LatencyText: '—' })
    expect(empty.histogram.samples).toBe(0)
    expect(empty.histogram.minutes.every((minute) => minute.samples === 0)).toBe(true)
  })
})
