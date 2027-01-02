import type { RouteRequest } from '@comlino/service'
import type { ConsoleRuntime } from '../runtime/console-runtime.js'
import { str } from './query.js'

function firstHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | undefined {
  const raw = headers[name] ?? headers[name.toLowerCase()]
  const value = Array.isArray(raw) ? raw[0] : raw
  const first = value?.split(',')[0]?.trim()
  return first === '' ? undefined : first
}

/** Derive the public origin from forwarding headers / Host. */
export function requestBaseUrl(request: RouteRequest): string | undefined {
  const headers = request.headers ?? {}
  const host = firstHeader(headers, 'x-forwarded-host') ?? firstHeader(headers, 'host')
  if (host === undefined) return undefined
  const proto = firstHeader(headers, 'x-forwarded-proto') ?? 'http'
  return `${proto}://${host}`
}

/** Resolve the externally reachable origin used in gateway entry URLs and snippets. */
export async function resolvePublicBaseUrl(
  runtime: ConsoleRuntime,
  requestOrigin?: string
): Promise<string> {
  const configured = str(await runtime.settings.get('nexmux.service.publicBaseUrl')).trim()
  const envValue = (process.env.NEXMUX_PUBLIC_BASE_URL ?? '').trim()
  const base =
    configured ||
    envValue ||
    (requestOrigin ?? '').trim() ||
    (process.env.NEXMUX_CONSOLE_URL ?? '').trim() ||
    'http://127.0.0.1:8082'
  return base.replace(/\/+$/, '').replace(/\/gw$/, '')
}
