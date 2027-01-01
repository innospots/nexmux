/** Observable policy telemetry sink; default implementation is in-memory. */
export interface PolicyMetricsSink {
  increment(name: string, labels?: Readonly<Record<string, string>>, value?: number): void
  gauge?(name: string, value: number, labels?: Readonly<Record<string, string>>): void
}

/** Lightweight deterministic metrics sink for tests and diagnostics. */
export class InMemoryPolicyMetrics implements PolicyMetricsSink {
  private readonly counters = new Map<string, number>()
  private readonly gauges = new Map<string, number>()

  increment(name: string, labels: Readonly<Record<string, string>> = {}, value = 1): void {
    const key = metricKey(name, labels)
    this.counters.set(key, (this.counters.get(key) ?? 0) + value)
  }

  gauge(name: string, value: number, labels: Readonly<Record<string, string>> = {}): void {
    this.gauges.set(metricKey(name, labels), value)
  }

  get(name: string, labels: Readonly<Record<string, string>> = {}): number {
    return this.counters.get(metricKey(name, labels)) ?? this.gauges.get(metricKey(name, labels)) ?? 0
  }

  snapshot(): Record<string, number> {
    return Object.fromEntries([...this.counters.entries(), ...this.gauges.entries()])
  }

  reset(): void {
    this.counters.clear()
    this.gauges.clear()
  }
}

/** Stable error carrying a machine-readable gateway error code. */
export class PolicyError extends Error {
  readonly code: string
  readonly retryAfterMs?: number

  constructor(code: string, message: string, retryAfterMs?: number) {
    super(message)
    this.name = 'PolicyError'
    this.code = code
    this.retryAfterMs = retryAfterMs
  }
}

export function metricKey(name: string, labels: Readonly<Record<string, string>>): string {
  const entries = Object.entries(labels).sort(([left], [right]) => left.localeCompare(right))
  if (entries.length === 0) return name
  return `${name}{${entries.map(([key, value]) => `${key}=${value}`).join(',')}}`
}
