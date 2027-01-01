import { build } from 'hdr-histogram-js'

export interface LatencyPercentiles {
  count: number
  p50Ms: number
  p95Ms: number
  p99Ms: number
  avgMs: number
}

type HdrHistogram = ReturnType<typeof build>

const MAX_LATENCY_MS = 3_600_000

function buildHistogram(): HdrHistogram {
  return build({
    lowestDiscernibleValue: 1,
    highestTrackableValue: MAX_LATENCY_MS,
    numberOfSignificantValueDigits: 3
  })
}

/**
 * Latency histogram wrapper backed by HdrHistogram (percentiles in milliseconds).
 * Values are clamped to [1, 3_600_000] ms to keep bucket allocation bounded.
 */
export class LatencyHistogram {
  private readonly histogram: HdrHistogram = buildHistogram()

  get count(): number {
    return this.histogram.totalCount
  }

  record(valueMs: number): void {
    if (!Number.isFinite(valueMs)) return
    const value = Math.min(MAX_LATENCY_MS, Math.max(1, Math.round(valueMs)))
    this.histogram.recordValue(value)
  }

  recordAll(values: Iterable<number>): void {
    for (const value of values) this.record(value)
  }

  /** Percentile in the 0..100 range (HdrHistogram returns nearest recorded equivalent value). */
  percentile(percentile: number): number {
    if (this.count === 0) return 0
    const clamped = Math.min(100, Math.max(0, percentile))
    return Math.min(MAX_LATENCY_MS, Math.round(this.histogram.getValueAtPercentile(clamped)))
  }

  mean(): number {
    return this.count === 0 ? 0 : this.histogram.mean
  }

  add(other: LatencyHistogram): void {
    if (other.count > 0) this.histogram.add(other.histogram)
  }

  summary(): LatencyPercentiles {
    if (this.count === 0) return { count: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, avgMs: 0 }
    return {
      count: this.count,
      p50Ms: this.percentile(50),
      p95Ms: this.percentile(95),
      p99Ms: this.percentile(99),
      avgMs: Math.round(this.mean() * 100) / 100
    }
  }

  reset(): void {
    this.histogram.reset()
  }
}

/** Build a latency histogram from raw millisecond values. */
export function latencyHistogramOf(values: Iterable<number>): LatencyHistogram {
  const histogram = new LatencyHistogram()
  histogram.recordAll(values)
  return histogram
}
