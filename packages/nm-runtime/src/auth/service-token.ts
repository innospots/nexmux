import { createHash } from 'node:crypto'
import { TokenService } from '@comlino/core/security'

export const NEXMUX_RUNTIME_PRINCIPAL = 'nexmux.runtime'

/** Build the HS256 service-token signer from explicit key or the framework master key. */
export function serviceTokenService(env: NodeJS.ProcessEnv = process.env): TokenService {
  const explicit = env.NEXMUX_SERVICE_TOKEN_KEY
  let key: Buffer
  if (explicit !== undefined && explicit.trim() !== '') {
    key = Buffer.from(explicit.trim(), 'base64')
  } else {
    const master = env.COMLINO_MASTER_KEY
    if (!master || master.trim() === '') {
      throw new Error('Missing NEXMUX_SERVICE_TOKEN_KEY or COMLINO_MASTER_KEY required for service tokens')
    }
    key = createHash('sha256').update(`${master}:nexmux-service-token-v1`).digest()
  }
  if (key.length < 32) throw new Error('Service token key must be at least 32 bytes')
  return new TokenService(key)
}

export interface MintServiceTokenInput {
  subject?: string
  applicationId: string
  realm?: string
  ttlSeconds?: number
  kind?: string
  env?: NodeJS.ProcessEnv
}

/** Mint a short-lived signed service principal token (never exposed to browsers). */
export function mintNexmuxServiceToken(input: MintServiceTokenInput): string {
  const tokens = serviceTokenService(input.env)
  return tokens.sign(
    {
      sub: input.subject ?? NEXMUX_RUNTIME_PRINCIPAL,
      realm: input.realm ?? 'admin',
      applicationId: input.applicationId,
      kind: input.kind ?? 'service',
      purpose: 'nexmux.internal'
    },
    input.ttlSeconds ?? 300
  )
}
