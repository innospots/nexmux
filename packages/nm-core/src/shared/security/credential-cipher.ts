import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

const ALGORITHM = 'aes-256-gcm'
const VERSION = 'v1'
const KEY_LENGTH = 32
const IV_LENGTH = 12

export interface EncryptedSecret {
  cipher: string
  hint: string
}

/** AES-256-GCM encryption for provider credentials. */
export class CredentialCipher {
  private readonly key: Buffer

  constructor(key: Buffer) {
    if (key.length !== KEY_LENGTH) {
      throw new Error(`Credential cipher key must be ${KEY_LENGTH} bytes`)
    }
    this.key = Buffer.from(key)
  }

  /** Parse a base64/hex 32-byte key from configuration or secret storage. */
  static fromEncoded(encoded: string): CredentialCipher {
    const trimmed = encoded.trim()
    const buffer = /^[0-9a-fA-F]{64}$/.test(trimmed)
      ? Buffer.from(trimmed, 'hex')
      : Buffer.from(trimmed, 'base64')
    return new CredentialCipher(buffer)
  }

  encrypt(plaintext: string): EncryptedSecret {
    if (plaintext.length === 0) throw new Error('Secret must not be empty')
    const iv = randomBytes(IV_LENGTH)
    const cipher = createCipheriv(ALGORITHM, this.key, iv)
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    const cipherText = [VERSION, iv.toString('base64'), tag.toString('base64'), encrypted.toString('base64')].join(':')
    return { cipher: cipherText, hint: maskSecret(plaintext) }
  }

  decrypt(cipherText: string): string {
    const parts = cipherText.split(':')
    if (parts.length !== 4 || parts[0] !== VERSION) {
      throw new Error('Unsupported credential cipher format')
    }
    const [, ivRaw, tagRaw, dataRaw] = parts
    if (!ivRaw || !tagRaw || !dataRaw) throw new Error('Malformed credential cipher')
    const iv = Buffer.from(ivRaw, 'base64')
    const tag = Buffer.from(tagRaw, 'base64')
    const data = Buffer.from(dataRaw, 'base64')
    const decipher = createDecipheriv(ALGORITHM, this.key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
  }
}

/** Mask a secret keeping at most the trailing four characters. */
export function maskSecret(secret: string): string {
  if (secret.length <= 4) return '****'
  return `****${secret.slice(-4)}`
}

/** Resolve the credential cipher from env vars, deriving a stable dev key from the master key. */
export function credentialCipherFromEnv(env: NodeJS.ProcessEnv = process.env): CredentialCipher {
  const explicit = env.NEXMUX_CREDENTIAL_KEY
  if (explicit !== undefined && explicit.trim() !== '') return CredentialCipher.fromEncoded(explicit)
  const master = env.COMLINO_MASTER_KEY
  if (!master || master.trim() === '') {
    throw new Error('Missing NEXMUX_CREDENTIAL_KEY or COMLINO_MASTER_KEY required to derive credential keys')
  }
  return new CredentialCipher(createHash('sha256').update(`${master}:nexmux-credential-v1`).digest())
}
