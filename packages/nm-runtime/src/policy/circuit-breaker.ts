import {
  CircuitState,
  ExponentialBackoff,
  Policy,
  circuitBreaker,
  isBrokenCircuitError,
  noJitterGenerator,
  type CircuitBreakerPolicy,
  type FailureReason,
  type IBreaker
} from 'cockatiel'
import { InMemoryPolicyMetrics, PolicyError, type PolicyMetricsSink } from './types.js'

export type CircuitStateName = 'CLOSED' | 'OPEN' | 'HALF_OPEN' | 'ISOLATED' | 'UNKNOWN'

export interface CircuitBreakerConfig {
  windowMs: number
  minSamples: number
  failureThreshold: number
  openDurationMs: number
  maxOpenDurationMs: number
  halfOpenProbeCalls: number
  maxTargets: number
}

export const DEFAULT_CIRCUIT_BREAKER_CONFIG: CircuitBreakerConfig = {
  windowMs: 60_000,
  minSamples: 10,
  failureThreshold: 0.5,
  openDurationMs: 30_000,
  maxOpenDurationMs: 300_000,
  halfOpenProbeCalls: 1,
  maxTargets: 1_000
}

export class CircuitOpenError extends PolicyError {
  readonly targetKey: string

  constructor(targetKey: string) {
    super('NMX_NO_AVAILABLE_MEMBER', `circuit is open for ${targetKey}`)
    this.name = 'CircuitOpenError'
    this.targetKey = targetKey
  }
}

/** Sliding-window breaker enforcing minSamples + failure threshold. */
export class WindowBreaker implements IBreaker {
  private readonly samples: Array<{ at: number; failed: boolean }> = []
  private readonly windowMs: number
  private readonly minSamples: number
  private readonly failureThreshold: number

  constructor(windowMs: number, minSamples: number, failureThreshold: number) {
    this.windowMs = windowMs
    this.minSamples = minSamples
    this.failureThreshold = failureThreshold
  }

  get state(): unknown {
    return this.samples
  }

  set state(value: unknown) {
    if (!Array.isArray(value)) return
    this.samples.length = 0
    for (const item of value) {
      if (item && typeof item === 'object' && 'at' in item && 'failed' in item) {
        this.samples.push({ at: Number(item.at), failed: Boolean(item.failed) })
      }
    }
  }

  success(): void {
    this.record(false)
  }

  failure(): boolean {
    this.record(true)
    return this.shouldOpen(Date.now())
  }

  private record(failed: boolean): void {
    this.samples.push({ at: Date.now(), failed })
  }

  private shouldOpen(now: number): boolean {
    const cutoff = now - this.windowMs
    while (this.samples.length > 0 && this.samples[0]!.at < cutoff) this.samples.shift()
    if (this.samples.length < this.minSamples) return false
    const failures = this.samples.filter((sample) => sample.failed).length
    return failures / this.samples.length >= this.failureThreshold
  }
}

/** Classifies upstream failures that should count against a provider circuit. */
export function isCircuitBreakerFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as { statusCode?: unknown; code?: unknown; name?: unknown; circuitFailure?: unknown }
  if (candidate.circuitFailure === true) return true
  if (candidate.circuitFailure === false) return false
  if (candidate.name === 'AbortError' || candidate.code === 'ABORT_ERR') return false
  if (typeof candidate.statusCode === 'number') {
    return candidate.statusCode === 429 || candidate.statusCode >= 500
  }
  return ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT'].includes(
    String(candidate.code ?? '')
  )
}

type StateListener = (targetKey: string, from: CircuitStateName, to: CircuitStateName) => void

/** Per-target Cockatiel circuit breaker cache with state/metrics hooks. */
export class CircuitBreakerManager {
  private readonly config: CircuitBreakerConfig
  private readonly metrics: PolicyMetricsSink
  private readonly listeners = new Set<StateListener>()
  private readonly policies = new Map<string, { policy: CircuitBreakerPolicy; lastState: CircuitStateName }>()

  constructor(
    config: Partial<CircuitBreakerConfig> = {},
    metrics: PolicyMetricsSink = new InMemoryPolicyMetrics()
  ) {
    this.config = { ...DEFAULT_CIRCUIT_BREAKER_CONFIG, ...config }
    this.metrics = metrics
  }

  onStateChange(listener: StateListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  stateOf(targetKey: string): CircuitStateName {
    const entry = this.policies.get(targetKey)
    return entry ? stateName(entry.policy.state) : 'CLOSED'
  }

  async execute<T>(targetKey: string, fn: (signal: AbortSignal) => Promise<T> | T, signal?: AbortSignal): Promise<T> {
    const broker = this.getOrCreate(targetKey)
    try {
      return await broker.policy.execute((context) => fn(context.signal), signal)
    } catch (error) {
      if (isBrokenCircuitError(error)) {
        this.metrics.increment('nexmux_circuit_breaker_rejections_total', { target: targetKey })
        throw new CircuitOpenError(targetKey)
      }
      throw error
    }
  }

  reset(targetKey?: string): void {
    if (targetKey === undefined) {
      this.policies.clear()
      return
    }
    this.policies.delete(targetKey)
  }

  targets(): string[] {
    return [...this.policies.keys()]
  }

  private getOrCreate(targetKey: string): { policy: CircuitBreakerPolicy; lastState: CircuitStateName } {
    const existing = this.policies.get(targetKey)
    if (existing) return existing
    if (this.policies.size >= this.config.maxTargets) {
      const oldest = this.policies.keys().next().value
      if (oldest !== undefined) this.policies.delete(oldest)
    }
    const breaker = new WindowBreaker(
      this.config.windowMs,
      this.config.minSamples,
      this.config.failureThreshold
    )
    const base = new Policy({
      errorFilter: (error) => isCircuitBreakerFailure(error),
      resultFilter: () => false
    })
    const backoff = new ExponentialBackoff({
      initialDelay: this.config.openDurationMs,
      maxDelay: this.config.maxOpenDurationMs,
      exponent: 2,
      generator: noJitterGenerator
    })
    const policy = circuitBreaker(base, {
      breaker,
      halfOpenAfter: backoff,
      halfOpenSampling: { calls: Math.max(1, this.config.halfOpenProbeCalls), threshold: 0 }
    })
    const entry = { policy, lastState: 'CLOSED' as CircuitStateName }
    policy.onStateChange((state: CircuitState) => {
      const next = stateName(state)
      const previous = entry.lastState
      entry.lastState = next
      this.metrics.gauge?.('nexmux_circuit_breaker_state', stateCode(next), { target: targetKey })
      if (previous !== next) {
        this.metrics.increment('nexmux_circuit_breaker_transitions_total', {
          target: targetKey,
          from: previous,
          to: next
        })
        for (const listener of this.listeners) listener(targetKey, previous, next)
      }
    })
    this.policies.set(targetKey, entry)
    return entry
  }
}

function stateName(state: CircuitState): CircuitStateName {
  switch (state) {
    case CircuitState.Closed:
      return 'CLOSED'
    case CircuitState.Open:
      return 'OPEN'
    case CircuitState.HalfOpen:
      return 'HALF_OPEN'
    case CircuitState.Isolated:
      return 'ISOLATED'
    default:
      return 'UNKNOWN'
  }
}

function stateCode(state: CircuitStateName): number {
  switch (state) {
    case 'CLOSED':
      return 0
    case 'OPEN':
      return 1
    case 'HALF_OPEN':
      return 2
    default:
      return 3
  }
}

export type { FailureReason }
