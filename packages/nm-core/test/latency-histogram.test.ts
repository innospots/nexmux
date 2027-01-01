import { describe, expect, it } from 'vitest'
import { LatencyHistogram, latencyHistogramOf } from '../src/index.js'

describe('LatencyHistogram (HdrHistogram)', () => {
  it('computes p50/p95/p99 and average from recorded samples', () => {
    const histogram = new LatencyHistogram()
    for (let value = 1; value <= 100; value += 1) histogram.record(value)
    expect(histogram.count).toBe(100)
    const summary = histogram.summary()
    expect(summary.count).toBe(100)
    expect(summary.p50Ms).toBeGreaterThanOrEqual(49)
    expect(summary.p50Ms).toBeLessThanOrEqual(51)
    expect(summary.p95Ms).toBe(95)
    expect(summary.p99Ms).toBe(99)
    expect(summary.avgMs).toBeGreaterThan(49)
    expect(summary.avgMs).toBeLessThan(52)
  })

  it('returns zeroed summaries for empty samples and clamps/ignores invalid values', () => {
    expect(new LatencyHistogram().summary()).toEqual({ count: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, avgMs: 0 })
    const histogram = new LatencyHistogram()
    histogram.record(Number.NaN)
    histogram.record(-5)
    histogram.record(0)
    histogram.record(10_000_000)
    expect(histogram.count).toBe(3)
    // -5/0 are clamped to 1ms, 10_000_000 clamps to the 1h bucket ceiling.
    expect(histogram.summary().p50Ms).toBe(1)
    expect(histogram.summary().p99Ms).toBe(3_600_000)
  })

  it('merges histograms and computes percentiles from raw values', () => {
    const left = latencyHistogramOf([10, 20, 30])
    const right = latencyHistogramOf([100, 200])
    left.add(right)
    expect(left.count).toBe(5)
    const summary = left.summary()
    expect(summary.p50Ms).toBe(30)
    expect(summary.p95Ms).toBe(200)
    left.reset()
    expect(left.count).toBe(0)
    expect(left.summary().p95Ms).toBe(0)
  })
})
