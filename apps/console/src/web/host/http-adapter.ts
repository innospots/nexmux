/**
 * Comlino HTTP adapter for the Pactor runtime.
 *
 * Comlino answers JSON APIs with `{ success, code, data, message }`, while
 * Pactor's default hooks expect a different envelope. This adapter unwraps
 * Comlino `Result` envelopes and turns failures into readable errors.
 */
import type { PactorHttpHooks } from '@pactor-app/app'
import { withCsrfHeader } from '@comlino/ui-modules'

interface ComlinoEnvelope {
  success?: unknown
  code?: unknown
  data?: unknown
  message?: unknown
}

const PASSWORD_CHANGE_PATH = '/change-password'

function redirectToPasswordChange(): void {
  if (typeof window === 'undefined') return
  if (window.location.pathname !== PASSWORD_CHANGE_PATH) {
    window.location.replace(PASSWORD_CHANGE_PATH)
  }
}

function isComlinoEnvelope(value: unknown): value is ComlinoEnvelope & { success: boolean } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as ComlinoEnvelope).success === 'boolean'
  )
}

export function createComlinoHttpAdapter(): PactorHttpHooks {
  return {
    request<T extends { headers?: Record<string, string> }>(config: T): T {
      return withCsrfHeader(config)
    },
    response(data) {
      if (!isComlinoEnvelope(data)) return data
      if (data.success) return data.data
      const message =
        typeof data.message === 'string' && data.message.trim() ? data.message : '请求失败'
      const code = typeof data.code === 'string' ? data.code : 'UNKNOWN'
      if (code === 'AUTH.PASSWORD_CHANGE_REQUIRED') redirectToPasswordChange()
      throw new Error(`${message} (${code})`)
    }
  }
}
