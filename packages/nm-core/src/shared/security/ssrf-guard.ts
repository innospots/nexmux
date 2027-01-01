export interface OutboundUrlOptions {
  /** Allow private/loopback ranges (local Ollama/LM Studio deployments). Link-local/metadata stays blocked. */
  allowPrivate?: boolean
  /** Allow plain http (default true for local/self-hosted providers). */
  allowHttp?: boolean
  purpose?: string
}

export class OutboundUrlError extends Error {
  readonly code = 'SSRF_BLOCKED'
  readonly reason: string

  constructor(reason: string) {
    super(`Blocked outbound URL (${reason})`)
    this.name = 'OutboundUrlError'
    this.reason = reason
  }
}

const METADATA_HOSTS = new Set([
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
  'metadata.azure.com',
  'metadata.azure.internal',
  '169.254.169.254'
])

function ipv4Parts(host: string): number[] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (match === null) return null
  const parts = match.slice(1).map((part) => Number(part))
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null
  return parts
}

function classifyIpv4(parts: number[]): { private: boolean; metadata: boolean; reason?: string } {
  const [a, b] = parts as [number, number, number, number]
  if (a === 169 && b === 254) return { private: true, metadata: true, reason: 'link-local/metadata address' }
  if (a === 0) return { private: true, metadata: false, reason: 'unspecified address' }
  if (a === 10) return { private: true, metadata: false, reason: 'private RFC1918 address' }
  if (a === 127) return { private: true, metadata: false, reason: 'loopback address' }
  if (a === 172 && b >= 16 && b <= 31) return { private: true, metadata: false, reason: 'private RFC1918 address' }
  if (a === 192 && b === 168) return { private: true, metadata: false, reason: 'private RFC1918 address' }
  if (a === 100 && b >= 64 && b <= 127) return { private: true, metadata: false, reason: 'carrier-grade NAT address' }
  if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return { private: true, metadata: false, reason: 'reserved address' }
  if (a === 198 && (b === 18 || b === 19)) return { private: true, metadata: false, reason: 'benchmark address' }
  if (a === 198 && b === 51 && parts[2] === 100) return { private: true, metadata: false, reason: 'documentation address' }
  if (a === 203 && b === 0 && parts[2] === 113) return { private: true, metadata: false, reason: 'documentation address' }
  if (a >= 224) return { private: true, metadata: false, reason: 'multicast/reserved address' }
  return { private: false, metadata: false }
}

function classifyIpv6(host: string): { private: boolean; metadata: boolean; reason?: string } {
  const normalized = host.toLowerCase()
  if (normalized === '::' || normalized === '::1') return { private: true, metadata: false, reason: 'IPv6 loopback/unspecified' }
  if (normalized.startsWith('fe80') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
    return { private: true, metadata: false, reason: 'IPv6 link-local address' }
  }
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return { private: true, metadata: false, reason: 'IPv6 unique-local address' }
  if (normalized.startsWith('ff')) return { private: true, metadata: false, reason: 'IPv6 multicast address' }
  const mapped = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(normalized)
  if (mapped !== null) {
    const parts = ipv4Parts(mapped[1]!)
    if (parts !== null) return classifyIpv4(parts)
  }
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized)
  if (mappedHex !== null) {
    const hi = parseInt(mappedHex[1]!, 16)
    const lo = parseInt(mappedHex[2]!, 16)
    return classifyIpv4([hi >> 8, hi & 0xff, lo >> 8, lo & 0xff])
  }
  return { private: false, metadata: false }
}

/**
 * Validate an outbound URL before server-side requests (Provider baseUrl, icon fetch,
 * webhooks, plugin fetches). Rejects non-http(s), credentials, metadata/link-local and
 * private/loopback ranges unless explicitly allowed for local deployments.
 */
export function assertSafeOutboundUrl(input: string, options: OutboundUrlOptions = {}): URL {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw new OutboundUrlError('invalid URL')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new OutboundUrlError(`unsupported protocol ${url.protocol}`)
  }
  if (url.protocol === 'http:' && options.allowHttp === false) {
    throw new OutboundUrlError('plain http is not allowed')
  }
  if (url.username !== '' || url.password !== '') {
    throw new OutboundUrlError('URL credentials are not allowed')
  }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (hostname === '') throw new OutboundUrlError('missing hostname')
  if (METADATA_HOSTS.has(hostname)) {
    throw new OutboundUrlError('metadata endpoint is not allowed')
  }
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    if (options.allowPrivate !== true) throw new OutboundUrlError('loopback address')
    return url
  }
  const ipv4 = ipv4Parts(hostname)
  if (ipv4 !== null) {
    const verdict = classifyIpv4(ipv4)
    if (verdict.metadata) throw new OutboundUrlError(verdict.reason ?? 'metadata address')
    if (verdict.private && options.allowPrivate !== true) throw new OutboundUrlError(verdict.reason ?? 'private address')
    return url
  }
  if (hostname.includes(':')) {
    const verdict = classifyIpv6(hostname)
    if (verdict.metadata) throw new OutboundUrlError(verdict.reason ?? 'metadata address')
    if (verdict.private && options.allowPrivate !== true) throw new OutboundUrlError(verdict.reason ?? 'private address')
  }
  return url
}

/** True when private/loopback outbound URLs are explicitly allowed via environment. */
export function privateOutboundAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.NEXMUX_ALLOW_PRIVATE_OUTBOUND_URLS ?? env.NEXMUX_ALLOW_PRIVATE_PROVIDER_URLS ?? ''
  return value === '1' || value.toLowerCase() === 'true'
}

export function isPrivateOrLocalUrl(input: string): boolean {
  try {
    assertSafeOutboundUrl(input, { allowPrivate: false })
    return false
  } catch (error) {
    return error instanceof OutboundUrlError && error.reason !== 'invalid URL' && !error.message.includes('unsupported protocol')
  }
}
