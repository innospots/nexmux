import { AppKeySecretHasher, appKeyHasherFromEnv } from '@nexmux/nm-core'
import type { ConfigSnapshot } from '@nexmux/nm-core'
import { GatewayError, authError } from '../gateway/errors.js'
import type { AuthenticatedClient, GatewayHttpRequest } from '../gateway/types.js'

function headerValue(headers: GatewayHttpRequest['headers'], name: string): string | undefined {
  const raw = headers[name.toLowerCase()]
  if (Array.isArray(raw)) return raw[0]
  return raw
}

/** Extract the AppKey secret from Authorization: Bearer or x-api-key. */
export function extractAppKeySecret(request: GatewayHttpRequest): string | undefined {
  const apiKey = headerValue(request.headers, 'x-api-key')
  if (apiKey && apiKey.trim() !== '') return apiKey.trim()
  const authorization = headerValue(request.headers, 'authorization')
  if (!authorization) return undefined
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim())
  return match?.[1]?.trim()
}

/** Authenticate a gateway request using HMAC-verified AppKey entries in the snapshot. */
export class AppKeyAuthenticator {
  private readonly hasher: AppKeySecretHasher

  constructor(hasher?: AppKeySecretHasher) {
    this.hasher = hasher ?? appKeyHasherFromEnv()
  }

  authenticate(request: GatewayHttpRequest, snapshot: ConfigSnapshot, now = new Date()): AuthenticatedClient {
    const secret = extractAppKeySecret(request)
    if (!secret) throw authError('NMX_AUTH_INVALID', 'Missing API key')
    let matched: { appKeyId: string; entry: Record<string, unknown> } | undefined
    for (const [appKeyId, raw] of Object.entries(snapshot.appKeys)) {
      const entry = raw as Record<string, unknown>
      const secretHash = typeof entry.secretHash === 'string' ? entry.secretHash : ''
      if (secretHash === '') continue
      if (this.hasher.verify(secret, secretHash)) {
        matched = { appKeyId, entry }
        break
      }
    }
    if (!matched) throw authError('NMX_AUTH_INVALID', 'Invalid API key')
    const { appKeyId, entry } = matched
    if (entry.status !== 'ACTIVE') throw authError('NMX_AUTH_DISABLED', 'API key is disabled', 403)
    const keyExpires = entry.expiresAt ? new Date(String(entry.expiresAt)) : null
    if (keyExpires && keyExpires.getTime() <= now.getTime()) throw authError('NMX_AUTH_EXPIRED', 'API key expired')
    const clientId = String(entry.clientId ?? '')
    const clientEntry = snapshot.clients[clientId] as Record<string, unknown> | undefined
    if (!clientEntry) throw authError('NMX_AUTH_INVALID', 'API key client not found')
    if (clientEntry.status !== 'ENABLED') throw authError('NMX_AUTH_DISABLED', 'Client is disabled', 403)
    const clientExpires = clientEntry.expiresAt ? new Date(String(clientEntry.expiresAt)) : null
    if (clientExpires && clientExpires.getTime() <= now.getTime()) throw authError('NMX_AUTH_EXPIRED', 'Client expired')
    return {
      clientId,
      clientCode: String(clientEntry.code ?? clientId),
      appKeyId,
      snapshot
    }
  }
}

export { GatewayError }
