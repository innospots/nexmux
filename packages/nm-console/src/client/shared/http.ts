import { CSRF_HEADER, readCsrfToken } from '@comlino/ui-modules'

/** Merge the double-submit CSRF cookie token into request headers. */
export function csrfHeaders(headers?: HeadersInit): Headers {
  const merged = new Headers(headers)
  const token = readCsrfToken()
  if (token !== undefined && token !== '') merged.set(CSRF_HEADER, token)
  return merged
}

/** Browser fetch wrapper that always echoes the CSRF token for unsafe methods. */
export function csrfFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return fetch(input, { ...init, headers: csrfHeaders(init?.headers) })
}
