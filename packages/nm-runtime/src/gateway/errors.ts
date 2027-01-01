/** OpenAI-compatible gateway error carrying a stable protocol error code. */
export class GatewayError extends Error {
  readonly statusCode: number
  readonly code: string
  readonly type: string
  readonly param: string | null
  readonly retryAfterMs?: number

  constructor(input: {
    statusCode: number
    code: string
    type: string
    message: string
    param?: string | null
    retryAfterMs?: number
  }) {
    super(input.message)
    this.name = 'GatewayError'
    this.statusCode = input.statusCode
    this.code = input.code
    this.type = input.type
    this.param = input.param ?? null
    this.retryAfterMs = input.retryAfterMs
  }

  toBody(): { error: { message: string; type: string; param: string | null; code: string } } {
    return {
      error: {
        message: this.message,
        type: this.type,
        param: this.param,
        code: this.code
      }
    }
  }
}

export function invalidRequest(message: string, param: string | null = null): GatewayError {
  return new GatewayError({ statusCode: 400, code: 'NMX_INVALID_REQUEST', type: 'invalid_request_error', message, param })
}

export function authError(code: string, message: string, statusCode = 401): GatewayError {
  return new GatewayError({
    statusCode,
    code,
    type: code === 'NMX_AUTH_DISABLED' ? 'permission_error' : 'authentication_error',
    message
  })
}

export function upstreamError(statusCode: number, code: string, message: string, type = 'upstream_error'): GatewayError {
  return new GatewayError({ statusCode, code, message, type })
}
