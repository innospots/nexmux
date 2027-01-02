import { CSRF_HEADER, loadRuntimeCookieNames, readCsrfToken } from '@comlino/ui-modules'

/**
 * The extension bundle carries its own copy of @comlino/ui-modules, so the
 * host's loadRuntimeCookieNames() call does not reach this copy. Load the
 * deployment's cookie names once before signing requests; deployments that use
 * the framework defaults still fall back to them when the endpoint is absent.
 */
let cookieNamesReady: Promise<unknown> | undefined
function ensureCookieNames(): Promise<unknown> {
  cookieNamesReady ??= loadRuntimeCookieNames('/api/runtime-config').catch(() => undefined)
  return cookieNamesReady
}

/** Merge the double-submit CSRF cookie token into request headers. */
export function csrfHeaders(headers?: HeadersInit): Headers {
  const merged = new Headers(headers)
  const token = readCsrfToken()
  if (token !== undefined && token !== '') merged.set(CSRF_HEADER, token)
  return merged
}

/** Browser fetch wrapper that always echoes the CSRF token for unsafe methods. */
export async function csrfFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  await ensureCookieNames()
  return fetch(input, { ...init, headers: csrfHeaders(init?.headers) })
}
