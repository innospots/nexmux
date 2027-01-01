import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from 'cordis'
import { stringify } from 'yaml'
import { DatabaseService, MigrationCatalog, MigrationRunner, createOrm, type Orm } from '@comlino/core/database'
import type { DatabaseConfig } from '@comlino/core/config'
import { CredentialCipher, NEXMUX_ENTITIES, PluginInstanceService } from '@nexmux/nm-core'
import { PluginHost, PluginHostError } from '../src/index.js'

const migrationsRoot = fileURLToPath(new URL('../../nm-core/migrations', import.meta.url))
const cipher = new CredentialCipher(Buffer.alloc(32, 11))
const tempDirs: string[] = []

interface OAuthCore {
  orm: Orm
  db: DatabaseService
  cleanup: () => Promise<void>
}

async function createCore(): Promise<OAuthCore> {
  const dir = mkdtempSync(join(tmpdir(), 'nexmux-oauth-db-'))
  tempDirs.push(dir)
  const filename = join(dir, 'oauth.sqlite')
  const database: DatabaseConfig = {
    driver: 'sqlite',
    connection: { filename },
    options: { journalMode: 'WAL', busyTimeoutMs: 5000 }
  }
  const orm = await createOrm({ database, entities: [...NEXMUX_ENTITIES] })
  const db = new DatabaseService(new Context(), orm)
  const catalog = new MigrationCatalog()
  catalog.add({ extensionId: 'nexmux.core', directory: migrationsRoot })
  await new MigrationRunner(db, catalog, database).run({ dialect: 'sqlite', lock: false })
  return {
    orm,
    db,
    cleanup: async () => {
      await db.close()
    }
  }
}

function writeOAuthPlugin(): string {
  const root = mkdtempSync(join(tmpdir(), 'nexmux-oauth-plugin-'))
  tempDirs.push(root)
  const dir = join(root, 'oauth-plugin')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'manifest.yaml'),
    stringify({
      schemaVersion: '1.0',
      id: 'oauth-plugin',
      name: 'OAuth Plugin',
      version: '1.0.0',
      kind: 'tools',
      entry: './plugin.mjs',
      capabilities: ['tools'],
      configSchema: {
        type: 'object',
        additionalProperties: false,
        properties: { clientId: { type: 'string' } }
      },
      setupSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          clientId: { type: 'string' },
          clientSecret: { type: 'string', format: 'secret' }
        }
      },
      auth: {
        methods: ['oauth2', 'device_code', 'apiKey'],
        apiKey: { headerName: 'X-API-Key' },
        oauth: {
          authorizeUrl: 'https://auth.local/authorize',
          tokenUrl: 'https://auth.local/token',
          deviceAuthorizeUrl: 'https://auth.local/device/code',
          deviceTokenUrl: 'https://auth.local/device/token',
          refreshUrl: 'https://auth.local/token',
          revokeUrl: 'https://auth.local/revoke',
          scopes: ['read', 'write'],
          clientId: 'manifest-client'
        }
      }
    })
  )
  writeFileSync(
    join(dir, 'plugin.mjs'),
    `export function tools(context) {
  return [{
    name: 'secure_tool',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    handler() { return { ok: true, hasToken: Boolean(context.secrets.accessToken), hasApiKey: Boolean(context.secrets.apiKey) } }
  }]
}
`
  )
  return root
}

function jsonResponse(value: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } })
}

async function createHost(
  core: OAuthCore,
  pluginsDir: string,
  fetcher: typeof fetch,
  clock: () => Date
): Promise<{ host: PluginHost; instances: PluginInstanceService }> {
  const instances = new PluginInstanceService(core.db, cipher)
  const host = new PluginHost({
    pluginsDir,
    verifyLock: false,
    instanceService: instances,
    oauthFetcher: fetcher,
    now: clock
  })
  await host.load()
  return { host, instances }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('Plugin OAuth2 flows', () => {
  it('runs authorization-code + PKCE with encrypted pendingAuth, expiry, replay protection and multi-instance callbacks', async () => {
    const core = await createCore()
    const pluginsDir = writeOAuthPlugin()
    let current = new Date('2027-01-01T00:00:00.000Z')
    const clock = () => current
    const tokenRequests: Array<Record<string, string>> = []
    let tokenCounter = 0
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === 'https://auth.local/token') {
        const params = Object.fromEntries(new URLSearchParams(String(init?.body ?? ''))) as Record<string, string>
        tokenRequests.push(params)
        tokenCounter += 1
        return jsonResponse({ access_token: `access-${tokenCounter}`, refresh_token: `refresh-${tokenCounter}`, token_type: 'Bearer', expires_in: 3600 })
      }
      return jsonResponse({ unexpected: url }, 404)
    }) as typeof fetch
    const { host, instances } = await createHost(core, pluginsDir, fetcher, clock)
    await host.setup('oauth-plugin', { config: { clientId: 'client-1' }, secrets: { clientSecret: 'client-secret-1' } })

    const started = await host.startOAuth('oauth-plugin', {
      method: 'oauth2',
      redirectUri: 'https://app.local/callback',
      scopes: ['read', 'write']
    })
    expect(started).toMatchObject({ kind: 'redirect', method: 'oauth2', redirectUri: 'https://app.local/callback' })
    const authorizeUrl = new URL(String(started.url))
    expect(authorizeUrl.origin + authorizeUrl.pathname).toBe('https://auth.local/authorize')
    expect(authorizeUrl.searchParams.get('response_type')).toBe('code')
    expect(authorizeUrl.searchParams.get('client_id')).toBe('client-1')
    expect(authorizeUrl.searchParams.get('redirect_uri')).toBe('https://app.local/callback')
    expect(authorizeUrl.searchParams.get('scope')).toBe('read write')
    expect(authorizeUrl.searchParams.get('state')).toBe(started.state)
    expect(authorizeUrl.searchParams.get('code_challenge_method')).toBe('S256')
    const challenge = authorizeUrl.searchParams.get('code_challenge') ?? ''
    expect(challenge.length).toBeGreaterThanOrEqual(40)

    // Pending state is encrypted at rest and status is AUTHORIZING.
    const pendingRows = (await core.db.raw.em.getConnection().execute('select status, auth_json from nm_plugin_instance')) as Array<Record<string, unknown>>
    expect(pendingRows[0]?.status).toBe('AUTHORIZING')
    const pendingText = JSON.stringify(pendingRows)
    expect(pendingText).toContain('pendingAuth')
    expect(pendingText).not.toContain(String(started.state))
    expect(pendingText).not.toContain('pendingAuth":{')

    // State mismatch is rejected without consuming the pending flow.
    await expect(host.completeOAuth('oauth-plugin', { code: 'code-1', state: 'wrong-state' })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_AUTH_STATE_INVALID'
    )
    expect(tokenRequests).toHaveLength(0)

    // Expired pendingAuth is rejected and cleared.
    current = new Date('2027-01-01T00:10:00.001Z')
    await expect(host.completeOAuth('oauth-plugin', { code: 'code-1', state: String(started.state) })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_AUTH_EXPIRED'
    )
    await expect(host.completeOAuth('oauth-plugin', { code: 'code-1', state: String(started.state) })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_AUTH_STATE_INVALID'
    )

    // Fresh flow: wrong state does not consume, correct state exchanges the code once.
    const second = await host.startOAuth('oauth-plugin', { redirectUri: 'https://app.local/callback' })
    await expect(host.completeOAuth('oauth-plugin', { code: 'code-2', state: 'bad' })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_AUTH_STATE_INVALID'
    )
    const completed = await host.completeOAuth('oauth-plugin', { code: 'code-2', state: String(second.state) })
    expect(completed).toMatchObject({ id: 'oauth-plugin', status: 'AUTHORIZED', auth: { method: 'oauth2', authorized: true } })
    expect(JSON.stringify(completed)).not.toContain('access-1')
    expect(JSON.stringify(completed)).not.toContain('refresh-1')
    expect(tokenRequests).toHaveLength(1)
    expect(tokenRequests[0]).toMatchObject({
      grant_type: 'authorization_code',
      code: 'code-2',
      redirect_uri: 'https://app.local/callback',
      client_id: 'client-1',
      client_secret: 'client-secret-1'
    })
    const verifier = tokenRequests[0]?.code_verifier ?? ''
    expect(verifier.length).toBeGreaterThanOrEqual(43)
    const secondChallenge = new URL(String(second.url)).searchParams.get('code_challenge') ?? ''
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(secondChallenge)

    expect(await instances.resolveSecrets('oauth-plugin')).toMatchObject({
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      clientSecret: 'client-secret-1'
    })
    const secretsRows = (await core.db.raw.em.getConnection().execute('select auth_json, secret_cipher_json from nm_plugin_instance')) as Array<Record<string, unknown>>
    expect(JSON.stringify(secretsRows)).not.toContain('access-1')
    expect(JSON.stringify(secretsRows)).not.toContain('refresh-1')
    expect(JSON.stringify(secretsRows)).not.toContain('client-secret-1')
    expect(JSON.stringify(secretsRows)).not.toContain('pendingAuth')

    // Replaying the same callback (same state/code) fails.
    await expect(host.completeOAuth('oauth-plugin', { code: 'code-2', state: String(second.state) })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_AUTH_STATE_INVALID'
    )
    expect(tokenRequests).toHaveLength(1)
    expect(host.tools().map((tool) => tool.qualifiedName)).toContain('oauth-plugin:secure_tool')
    expect(await host.invokeTool('oauth-plugin:secure_tool', {})).toEqual({ ok: true, hasToken: true, hasApiKey: false })

    // Multi-instance: start on one node and complete on another sharing the same DB.
    const nodeA = await createHost(core, pluginsDir, fetcher, clock)
    const nodeB = await createHost(core, pluginsDir, fetcher, clock)
    const third = await nodeA.host.startOAuth('oauth-plugin', { redirectUri: 'https://app.local/callback' })
    const crossNode = await nodeB.host.completeOAuth('oauth-plugin', { code: 'code-3', state: String(third.state) })
    expect(crossNode).toMatchObject({ status: 'AUTHORIZED' })
    expect(tokenRequests.at(-1)).toMatchObject({ code: 'code-3' })
    expect((await instances.resolveSecrets('oauth-plugin')).accessToken).toBe('access-2')
    await expect(nodeA.host.completeOAuth('oauth-plugin', { code: 'code-3', state: String(third.state) })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_AUTH_STATE_INVALID'
    )
    await core.cleanup()
  })

  it('supports device-code authorization polling, slow_down, expiry and denial', async () => {
    const core = await createCore()
    const pluginsDir = writeOAuthPlugin()
    let current = new Date('2027-01-01T00:00:00.000Z')
    const clock = () => current
    let pollResponses: Array<{ status: number; body: Record<string, unknown> }> = []
    const deviceRequests: Array<Record<string, string>> = []
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === 'https://auth.local/device/code') {
        deviceRequests.push(Object.fromEntries(new URLSearchParams(String(init?.body ?? ''))) as Record<string, string>)
        return jsonResponse({
          device_code: 'device-secret-code',
          user_code: 'ABCD-EFGH',
          verification_uri: 'https://auth.local/device',
          expires_in: 600,
          interval: 5
        })
      }
      if (url === 'https://auth.local/device/token') {
        const next = pollResponses.shift() ?? { status: 400, body: { error: 'authorization_pending' } }
        return jsonResponse(next.body, next.status)
      }
      return jsonResponse({ unexpected: url }, 404)
    }) as typeof fetch
    const { host, instances } = await createHost(core, pluginsDir, fetcher, clock)
    await host.setup('oauth-plugin', { config: { clientId: 'client-1' }, secrets: { clientSecret: 'client-secret-1' } })

    const started = await host.startOAuth('oauth-plugin', { method: 'device_code', scopes: ['read'] })
    expect(started).toMatchObject({ kind: 'device_code', method: 'device_code', userCode: 'ABCD-EFGH', verificationUri: 'https://auth.local/device', interval: 5 })
    expect(deviceRequests[0]).toMatchObject({ client_id: 'client-1', scope: 'read' })
    const pendingRow = JSON.stringify(await core.db.raw.em.getConnection().execute('select auth_json from nm_plugin_instance'))
    expect(pendingRow).not.toContain('device-secret-code')
    expect(pendingRow).not.toContain('ABCD-EFGH')

    pollResponses = [
      { status: 400, body: { error: 'authorization_pending' } },
      { status: 400, body: { error: 'slow_down', interval: 10 } },
      { status: 200, body: { access_token: 'device-access', refresh_token: 'device-refresh', token_type: 'Bearer', expires_in: 1800 } }
    ]
    expect(await host.pollDeviceCode('oauth-plugin')).toMatchObject({ status: 'pending', interval: 5 })
    expect(await host.pollDeviceCode('oauth-plugin')).toMatchObject({ status: 'pending', interval: 10 })
    const authorized = await host.pollDeviceCode('oauth-plugin')
    expect(authorized).toMatchObject({ status: 'authorized', plugin: { id: 'oauth-plugin', status: 'AUTHORIZED', auth: { method: 'device_code' } } })
    expect(await host.pollDeviceCode('oauth-plugin')).toMatchObject({ status: 'invalid' })
    expect(await instances.resolveSecrets('oauth-plugin')).toMatchObject({ accessToken: 'device-access', refreshToken: 'device-refresh' })
    expect(await host.invokeTool('oauth-plugin:secure_tool', {})).toEqual({ ok: true, hasToken: true, hasApiKey: false })

    // Expired device code clears pending state.
    await host.startOAuth('oauth-plugin', { method: 'device_code' })
    current = new Date('2027-01-01T00:10:00.001Z')
    expect(await host.pollDeviceCode('oauth-plugin')).toMatchObject({ status: 'expired' })
    expect(await host.pollDeviceCode('oauth-plugin')).toMatchObject({ status: 'invalid' })

    // Access denied clears pending state.
    await host.startOAuth('oauth-plugin', { method: 'device_code' })
    pollResponses = [{ status: 400, body: { error: 'access_denied' } }]
    expect(await host.pollDeviceCode('oauth-plugin')).toMatchObject({ status: 'denied' })
    expect(await host.pollDeviceCode('oauth-plugin')).toMatchObject({ status: 'invalid' })
    await core.cleanup()
  })

  it('refreshes tokens, revokes OAuth credentials and rotates API keys', async () => {
    const core = await createCore()
    const pluginsDir = writeOAuthPlugin()
    const current = new Date('2027-01-01T00:00:00.000Z')
    const clock = () => current
    const tokenRequests: Array<Record<string, string>> = []
    const revokeRequests: Array<Record<string, string>> = []
    let tokenCall = 0
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === 'https://auth.local/token') {
        const params = Object.fromEntries(new URLSearchParams(String(init?.body ?? ''))) as Record<string, string>
        tokenRequests.push(params)
        if (params.grant_type === 'refresh_token') {
          return jsonResponse({ access_token: 'access-refreshed', refresh_token: 'refresh-rotated', token_type: 'Bearer', expires_in: 7200 })
        }
        tokenCall += 1
        return jsonResponse({ access_token: `access-${tokenCall}`, refresh_token: `refresh-${tokenCall}`, token_type: 'Bearer', expires_in: 3600 })
      }
      if (url === 'https://auth.local/revoke') {
        revokeRequests.push(Object.fromEntries(new URLSearchParams(String(init?.body ?? ''))) as Record<string, string>)
        return jsonResponse({ ok: true })
      }
      return jsonResponse({ unexpected: url }, 404)
    }) as typeof fetch
    const { host, instances } = await createHost(core, pluginsDir, fetcher, clock)
    await host.setup('oauth-plugin', { config: { clientId: 'client-1' }, secrets: { clientSecret: 'client-secret-1' } })

    // Authorize through OAuth first.
    const started = await host.startOAuth('oauth-plugin', { redirectUri: 'https://app.local/callback' })
    await host.completeOAuth('oauth-plugin', { code: 'code-1', state: String(started.state) })
    expect((await instances.resolveSecrets('oauth-plugin')).accessToken).toBe('access-1')

    const refreshed = await host.refreshAuth('oauth-plugin')
    expect(refreshed).toMatchObject({ status: 'AUTHORIZED', auth: { method: 'oauth2', authorized: true } })
    expect(tokenRequests.at(-1)).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-1',
      client_id: 'client-1',
      client_secret: 'client-secret-1'
    })
    expect(await instances.resolveSecrets('oauth-plugin')).toMatchObject({
      accessToken: 'access-refreshed',
      refreshToken: 'refresh-rotated'
    })
    const refreshedInstance = await instances.get('oauth-plugin')
    expect(refreshedInstance?.auth).toMatchObject({
      method: 'oauth2',
      expiresAt: '2027-01-01T02:00:00.000Z',
      refreshedAt: current.toISOString()
    })

    const revoked = await host.revokeAuth('oauth-plugin')
    expect(revoked).toMatchObject({ id: 'oauth-plugin', status: 'NEEDS_AUTH' })
    expect(revoked.auth).toBeNull()
    expect(revokeRequests.at(-1)).toMatchObject({ token: 'refresh-rotated', token_type_hint: 'refresh_token' })
    const afterRevoke = await instances.resolveSecrets('oauth-plugin')
    expect(afterRevoke.accessToken).toBeUndefined()
    expect(afterRevoke.refreshToken).toBeUndefined()
    expect(afterRevoke.clientSecret).toBe('client-secret-1')
    expect((await instances.get('oauth-plugin'))?.status).toBe('NEEDS_AUTH')
    expect(host.tools().some((tool) => tool.pluginId === 'oauth-plugin')).toBe(false)

    // API key rotation replaces the stored secret and re-enables capabilities.
    const rotated = await host.rotateApiKey('oauth-plugin', { apiKey: 'sk-old-1234' })
    expect(rotated).toMatchObject({ status: 'AUTHORIZED', auth: { method: 'apiKey', authorized: true } })
    expect(JSON.stringify(rotated)).not.toContain('sk-old-1234')
    expect((await instances.get('oauth-plugin'))?.auth).toMatchObject({ method: 'apiKey', hint: '****1234' })
    expect((await instances.resolveSecrets('oauth-plugin')).apiKey).toBe('sk-old-1234')
    expect(await host.invokeTool('oauth-plugin:secure_tool', {})).toEqual({ ok: true, hasToken: false, hasApiKey: true })
    await host.rotateApiKey('oauth-plugin', { apiKey: 'sk-new-5678' })
    expect((await instances.get('oauth-plugin'))?.auth).toMatchObject({ method: 'apiKey', hint: '****5678' })
    expect((await instances.resolveSecrets('oauth-plugin')).apiKey).toBe('sk-new-5678')
    const raw = JSON.stringify(await core.db.raw.em.getConnection().execute('select secret_cipher_json, auth_json from nm_plugin_instance'))
    expect(raw).not.toContain('sk-old-1234')
    expect(raw).not.toContain('sk-new-5678')
    await expect(host.rotateApiKey('oauth-plugin', { apiKey: '   ' })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_AUTH_INVALID'
    )

    // Layer check sanity: file content remains readable after writes.
    expect(readFileSync(join(pluginsDir, 'oauth-plugin', 'manifest.yaml'), 'utf8')).toContain('oauth-plugin')
    await core.cleanup()
  })
})
