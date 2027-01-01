import { TimeoutStrategy, isTaskCancelledError, timeout } from 'cockatiel'
import { PolicyError } from './types.js'

export class PolicyTimeoutError extends PolicyError {
  constructor(timeoutMs: number) {
    super('NMX_TIMEOUT', `operation timed out after ${timeoutMs}ms`)
    this.name = 'PolicyTimeoutError'
  }
}

export interface TimeoutOptions {
  timeoutMs: number
  strategy?: 'AGGRESSIVE' | 'COOPERATIVE'
  signal?: AbortSignal
}

/** Cockatiel timeout wrapper mapping cancellation to the gateway timeout code. */
export async function executeWithTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T> | T,
  options: TimeoutOptions
): Promise<T> {
  if (options.timeoutMs <= 0) throw new PolicyTimeoutError(options.timeoutMs)
  const strategy =
    options.strategy === 'COOPERATIVE' ? TimeoutStrategy.Cooperative : TimeoutStrategy.Aggressive
  const policy = timeout(options.timeoutMs, { strategy, abortOnReturn: true })
  let timedOut = false
  const dispose = policy.onTimeout(() => {
    timedOut = true
  })
  try {
    return await policy.execute((context) => fn(context.signal), options.signal)
  } catch (error) {
    if (timedOut || isTaskCancelledError(error)) throw new PolicyTimeoutError(options.timeoutMs)
    throw error
  } finally {
    dispose.dispose()
  }
}
