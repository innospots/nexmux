import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const SECRET_PREFIX = 'nmxk_'
const SECRET_BYTES = 24

export interface GeneratedAppKeySecret {
  plaintext: string
  secretHash: string
  secretHint: string
}

/** AppKey secret generation and HMAC-SHA-256 verification. */
export class AppKeySecretHasher {
  private readonly pepper: string

  constructor(pepper: string) {
    if (pepper.trim().length < 16) {
      throw new Error('AppKey secret pepper must be at least 16 characters')
    }
    this.pepper = pepper
  }

  generate(): GeneratedAppKeySecret {
    const plaintext = `${SECRET_PREFIX}${randomBytes(SECRET_BYTES).toString('base64url')}`
    return {
      plaintext,
      secretHash: this.hash(plaintext),
      secretHint: `****${plaintext.slice(-4)}`
    }
  }

  hash(secret: string): string {
    return createHmac('sha256', this.pepper).update(secret).digest('hex')
  }

  verify(secret: string, expectedHash: string): boolean {
    const actual = Buffer.from(this.hash(secret), 'hex')
    const expected = Buffer.from(expectedHash, 'hex')
    if (actual.length !== expected.length) return false
    return timingSafeEqual(actual, expected)
  }
}

/** Resolve the AppKey HMAC pepper from env vars, deriving a stable value from the master key. */
export function appKeyHasherFromEnv(env: NodeJS.ProcessEnv = process.env): AppKeySecretHasher {
  const explicit = env.NEXMUX_APP_KEY_PEPPER
  if (explicit !== undefined && explicit.trim().length >= 16) return new AppKeySecretHasher(explicit)
  const master = env.COMLINO_MASTER_KEY
  if (!master || master.trim() === '') {
    throw new Error('Missing NEXMUX_APP_KEY_PEPPER or COMLINO_MASTER_KEY required to derive AppKey pepper')
  }
  const pepper = createHash('sha256').update(`${master}:nexmux-app-key-pepper-v1`).digest('hex')
  return new AppKeySecretHasher(pepper)
}
