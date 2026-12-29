import type { RouteRequest } from '@comlino/service'
import { asRecord, str } from './query.js'

export function queryOf(request: RouteRequest): Record<string, unknown> {
  return asRecord(request.query)
}

export function bodyOf(request: RouteRequest): unknown {
  return request.body ?? {}
}

export function paramsOf(request: RouteRequest): Record<string, string> {
  const value = asRecord(request.params)
  const result: Record<string, string> = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') result[key] = item
  }
  return result
}

/** Read a business key from `?code=`, path params, or body fallback. */
export function codeOf(request: RouteRequest): string {
  const query = queryOf(request)
  const params = paramsOf(request)
  return str(query.code) || params.code || params.id || str(asRecord(request.body).code)
}
