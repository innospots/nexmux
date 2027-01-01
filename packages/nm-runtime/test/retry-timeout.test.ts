import { ConstantBackoff } from 'cockatiel'
import { describe, expect, it } from 'vitest'
import {
  PolicyTimeoutError,
  RetryService,
  executeWithTimeout,
  isRetryableError
} from '../src/index.js'

function statusError(statusCode: number): Error {
  return Object.assign(new Error(`status ${statusCode}`), { statusCode })
}

describe('RetryService', () => {
  it('retries retryable failures and returns the successful attempt', async () => {
    const retry = new RetryService({ maxAttempts: 3, backoff: new ConstantBackoff(1) })
    const attempts: number[] = []
    const result = await retry.execute(async (attempt) => {
      attempts.push(attempt)
      if (attempt < 3) throw statusError(503)
      return `ok-${attempt}`
    })
    expect(result).toBe('ok-3')
    expect(attempts).toEqual([1, 2, 3])
  })

  it('does not retry non-retryable errors and fails after budget exhaustion', async () => {
    const retry = new RetryService({ maxAttempts: 3, backoff: new ConstantBackoff(1) })
    let attempts = 0
    await expect(
      retry.execute(() => {
        attempts += 1
        throw statusError(400)
      })
    ).rejects.toThrow('status 400')
    expect(attempts).toBe(1)

    attempts = 0
    await expect(
      retry.execute(() => {
        attempts += 1
        throw statusError(429)
      })
    ).rejects.toThrow('status 429')
    expect(attempts).toBe(3)
    expect(isRetryableError(statusError(429))).toBe(true)
    expect(isRetryableError(statusError(422))).toBe(false)
    expect(isRetryableError(Object.assign(new Error('reset'), { code: 'ECONNRESET' }))).toBe(true)
    expect(isRetryableError(Object.assign(new Error('aborted'), { name: 'AbortError' }))).toBe(false)
  })
})

describe('executeWithTimeout', () => {
  it('resolves fast work and maps elapsed timeouts to NMX_TIMEOUT', async () => {
    expect(await executeWithTimeout(async () => 'done', { timeoutMs: 50 })).toBe('done')
    await expect(
      executeWithTimeout(
        (signal) =>
          new Promise((resolve, reject) => {
            const timer = setTimeout(() => resolve('late'), 100)
            signal.addEventListener('abort', () => {
              clearTimeout(timer)
              reject(new Error('late work cancelled'))
            })
          }),
        { timeoutMs: 5 }
      )
    ).rejects.toSatisfy((error) => error instanceof PolicyTimeoutError && error.code === 'NMX_TIMEOUT')
  })
})
