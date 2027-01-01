import { ExponentialBackoff, Policy, noJitterGenerator, retry, type IBackoffFactory } from 'cockatiel'

export interface RetryConfig {
  maxAttempts: number
  initialDelayMs: number
  maxDelayMs: number
  backoff?: IBackoffFactory<unknown>
}

export const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxAttempts: 3,
  initialDelayMs: 200,
  maxDelayMs: 2_000
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 502, 503, 504])
const RETRYABLE_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET'
])

/** Retryable failure classification shared by retry and failover logic. */
export function isRetryableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as { statusCode?: unknown; code?: unknown; name?: unknown; retryable?: unknown }
  if (candidate.name === 'AbortError' || candidate.code === 'ABORT_ERR') return false
  if (typeof candidate.retryable === 'boolean') return candidate.retryable
  if (typeof candidate.statusCode === 'number') return RETRYABLE_STATUS.has(candidate.statusCode)
  return RETRYABLE_CODES.has(String(candidate.code ?? ''))
}

/** Cockatiel retry policy wrapper with gateway error classification. */
export class RetryService {
  private readonly policy: ReturnType<typeof retry>
  private readonly config: RetryConfig

  constructor(config: Partial<RetryConfig> = {}) {
    this.config = { ...DEFAULT_RETRY_CONFIG, ...config }
    const backoff =
      config.backoff ??
      new ExponentialBackoff({
        initialDelay: this.config.initialDelayMs,
        maxDelay: this.config.maxDelayMs,
        exponent: 2,
        generator: noJitterGenerator
      })
    const base = new Policy({
      errorFilter: (error) => isRetryableError(error),
      resultFilter: () => false
    })
    this.policy = retry(base, {
      maxAttempts: Math.max(0, this.config.maxAttempts - 1),
      backoff
    })
  }

  execute<T>(fn: (attempt: number) => Promise<T> | T, signal?: AbortSignal): Promise<T> {
    let attempt = 0
    return this.policy.execute(async () => {
      attempt += 1
      return fn(attempt)
    }, signal)
  }

  get maxAttempts(): number {
    return this.config.maxAttempts
  }
}
