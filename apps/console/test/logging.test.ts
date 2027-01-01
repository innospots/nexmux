import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Context } from 'cordis'
import { parse } from 'yaml'
import { LoggingService } from '@comlino/core/logging'

const consoleRoot = fileURLToPath(new URL('..', import.meta.url))
const gatewayRoot = fileURLToPath(new URL('../../gateway', import.meta.url))

function configuredRedact(root: string, profile: 'dev' | 'prod'): string[] {
  const raw = readFileSync(`${root}/config/application.${profile}.yaml`, 'utf8')
  const parsed = parse(raw) as { logging?: { redact?: string[] } }
  return parsed.logging?.redact ?? []
}

describe('Pino logging redaction configuration', () => {
  it('declares mandatory Nexmux redaction paths for console and gateway profiles', () => {
    for (const root of [consoleRoot, gatewayRoot]) {
      for (const profile of ['dev', 'prod'] as const) {
        const redact = configuredRedact(root, profile)
        expect(redact, `${root} ${profile}`).toEqual(
          expect.arrayContaining([
            'api_key',
            '*.api_key',
            'secretCipher',
            'secretCipherJson',
            'secretEnvelope',
            'pendingAuth',
            'client_secret',
            'access_token',
            'refresh_token',
            'req.headers["x-api-key"]',
            'req.headers["x-comlino-csrf"]',
            'res.headers["set-cookie"]'
          ])
        )
      }
    }
  })

  it('redacts secrets and sensitive headers through the framework Pino logger', async () => {
    const logging = new LoggingService(new Context(), {
      level: 'info',
      format: 'json',
      memory: true,
      redact: configuredRedact(consoleRoot, 'prod')
    })
    const secrets = [
      'sk-config-secret',
      'tok-secret',
      'pw-secret',
      'sk-header-secret',
      'Bearer auth-secret',
      'session-cookie-secret',
      'sk-req-secret',
      'csrf-secret',
      'cookie-secret',
      'cipher-secret',
      'pending-secret',
      'client-secret-value',
      'refresh-secret',
      'access-secret',
      'hash-secret'
    ]
    logging.get('test').info(
      {
        msg: 'sensitive log probe',
        apiKey: 'sk-config-secret',
        token: 'tok-secret',
        password: 'pw-secret',
        api_key: 'sk-config-secret',
        headers: { 'x-api-key': 'sk-header-secret', authorization: 'Bearer auth-secret' },
        req: { headers: { cookie: 'session-cookie-secret', 'x-api-key': 'sk-req-secret', 'x-comlino-csrf': 'csrf-secret' } },
        res: { headers: { 'set-cookie': 'cookie-secret' } },
        secretCipher: 'cipher-secret',
        secretCipherJson: { apiKey: 'cipher-secret' },
        pendingAuth: { cipher: 'pending-secret' },
        client_secret: 'client-secret-value',
        refresh_token: 'refresh-secret',
        access_token: 'access-secret',
        passwordHash: 'hash-secret'
      },
      'redaction probe'
    )
    await logging.flush()
    const text = logging.getMemoryLines().join('\n')
    expect(text).toContain('redaction probe')
    expect(text).toContain('[REDACTED]')
    for (const secret of secrets) expect(text, secret).not.toContain(secret)
  })
})
