import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { stringify } from 'yaml'
import {
  DistributedRateLimiter,
  InMemoryPolicyMetrics,
  PluginHost,
  PluginHostError,
  computePluginDigest,
  type DistributedCounterStore
} from '../src/index.js'

const tempDirs: string[] = []

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

function writeEchoPlugin(root: string): string {
  const dir = join(root, 'echo-tools')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'manifest.yaml'),
    stringify({
      schemaVersion: '1.0',
      id: 'echo-tools',
      name: 'Echo Tools',
      version: '1.0.0',
      description: 'Test plugin',
      kind: 'tools',
      entry: './plugin.mjs',
      capabilities: ['tools', 'provider-templates'],
      configSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          prefix: { type: 'string', default: 'echo' },
          apiKey: { type: 'string', format: 'secret' }
        }
      },
      setupSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          prefix: { type: 'string', default: 'echo' },
          apiKey: { type: 'string', format: 'secret' }
        }
      },
      auth: {
        methods: ['apiKey', 'oauth2'],
        oauth: { tokenUrl: 'https://oauth.local/token', scopes: ['read', 'write'] }
      },
      functions: ['setup', 'authorize', 'diagnostics', 'providerTemplates', 'tools']
    })
  )
  writeFileSync(
    join(dir, 'plugin.mjs'),
    `export function providerTemplates() {
  return [{ code: 'echo-provider', name: 'Echo Provider', icon: 'echo', category: 'vendor', baseUrl: 'https://echo.local/v1', protocol: 'openai-chat', models: ['echo-1'], capabilities: ['text'] }]
}
export function tools(context) {
  return [{
    name: 'echo',
    description: 'Echo text with configured prefix',
    inputSchema: { type: 'object', required: ['text'], additionalProperties: false, properties: { text: { type: 'string', minLength: 1 } } },
    outputSchema: { type: 'object', required: ['text'], properties: { text: { type: 'string' } } },
    handler(args) { return { text: (context.config.prefix ?? 'echo') + ':' + args.text } }
  }]
}
export function setup(_context, input) {
  return { config: { prefix: input.config.prefix ?? 'configured' } }
}
export function diagnostics(context) {
  return { prefix: context.config.prefix ?? null, apiKey: context.secrets.apiKey ?? null, nested: { token: context.secrets.accessToken ?? null } }
}
`
  )
  return dir
}

describe('PluginHost', () => {
  it('loads plugins, validates manifests and registers tools/provider templates', async () => {
    const root = tempDir('nexmux-plugins-')
    writeEchoPlugin(root)
    const host = new PluginHost({ pluginsDir: root, verifyLock: false })
    await host.load()
    const list = host.list()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ id: 'echo-tools', name: 'Echo Tools', version: '1.0.0', kind: 'tools', status: 'LOADED', error: null })
    expect(host.providerTemplates()).toMatchObject([
      { code: 'echo-provider', pluginId: 'echo-tools', baseUrl: 'https://echo.local/v1', protocol: 'openai-chat' }
    ])
    expect(host.tools()).toMatchObject([
      { name: 'echo', qualifiedName: 'echo-tools:echo', pluginId: 'echo-tools', inputSchema: { required: ['text'] } }
    ])
    expect(await host.invokeTool('echo', { text: 'hi' })).toEqual({ text: 'echo:hi' })
    expect(await host.invokeTool('echo-tools:echo', { text: 'yo' })).toEqual({ text: 'echo:yo' })
    await expect(host.invokeTool('echo', {})).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_VALIDATION'
    )
    await expect(host.invokeTool('missing', {})).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_TOOL_NOT_FOUND'
    )
  })

  it('applies setup schema defaults, separates secrets, authorizes apiKey/oauth2 and redacts diagnostics', async () => {
    const root = tempDir('nexmux-plugins-')
    writeEchoPlugin(root)
    let oauthRequest: { url: string; body: string; headers: Record<string, string> } | undefined
    const oauthFetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      oauthRequest = {
        url: String(input),
        body: String(init?.body ?? ''),
        headers: (init?.headers ?? {}) as Record<string, string>
      }
      return new Response(JSON.stringify({ access_token: 'oauth-access-token-secret', token_type: 'Bearer', expires_in: 3600, refresh_token: 'oauth-refresh' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    }) as typeof fetch
    const host = new PluginHost({ pluginsDir: root, verifyLock: false, oauthFetcher })
    await host.load()

    const configured = await host.setup('echo-tools', {
      config: { apiKey: 'sk-setup-secret-1234' }
    })
    expect(configured).toMatchObject({ config: { prefix: 'echo' }, secretKeys: ['apiKey'] })
    expect(JSON.stringify(configured)).not.toContain('sk-setup-secret-1234')
    expect(await host.invokeTool('echo', { text: 'after' })).toEqual({ text: 'echo:after' })

    await expect(
      host.setup('echo-tools', { config: { unknown: true } })
    ).rejects.toSatisfy((error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_VALIDATION')

    const authorized = await host.authorize('echo-tools', { method: 'apiKey', apiKey: 'sk-auth-secret-9999' })
    expect(authorized.auth).toMatchObject({ method: 'apiKey', authorized: true })
    expect(JSON.stringify(authorized)).not.toContain('sk-auth-secret-9999')

    const oauth = await host.authorize('echo-tools', { method: 'oauth2', clientId: 'client-1', clientSecret: 'client-secret-1' })
    expect(oauth.auth).toMatchObject({ method: 'oauth2', authorized: true })
    expect(oauthRequest?.url).toBe('https://oauth.local/token')
    expect(oauthRequest?.body).toContain('grant_type=client_credentials')
    expect(oauthRequest?.body).toContain('client_id=client-1')
    expect(oauthRequest?.body).toContain('scope=read+write')
    expect(JSON.stringify(oauth)).not.toContain('oauth-access-token-secret')

    const diagnostics = await host.diagnostics('echo-tools')
    const text = JSON.stringify(diagnostics)
    expect(text).not.toContain('sk-setup-secret-1234')
    expect(text).not.toContain('sk-auth-secret-9999')
    expect(text).not.toContain('oauth-access-token-secret')
    expect(text).not.toContain('oauth-refresh')
    expect(text).not.toContain('client-secret-1')

    const unsupported = await host.authorize('echo-tools', { method: 'magic' }).catch((error: unknown) => error)
    expect(unsupported).toSatisfy((error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_AUTH_UNSUPPORTED')

    const disabled = await host.setStatus('echo-tools', 'DISABLED')
    expect(disabled.status).toBe('DISABLED')
    expect(host.tools()).toHaveLength(0)
    expect(host.providerTemplates()).toHaveLength(0)
  })

  it('verifies plugin lock digests and reports mismatches or missing locks', async () => {
    const root = tempDir('nexmux-lock-')
    const dir = writeEchoPlugin(root)
    const digest = await computePluginDigest(dir)
    writeFileSync(
      join(root, 'plugins.lock.yaml'),
      stringify({ schemaVersion: '1.0', plugins: [{ id: 'echo-tools', version: '1.0.0', digest }] }),
      'utf8'
    )
    const verified = new PluginHost({ pluginsDir: root, verifyLock: true })
    await verified.load()
    expect(verified.list()[0]).toMatchObject({ id: 'echo-tools', status: 'LOADED', error: null })

    writeFileSync(join(dir, 'plugin.mjs'), 'export function tools() { return [] }\n')
    const tampered = new PluginHost({ pluginsDir: root, verifyLock: true })
    await tampered.load()
    expect(tampered.list()[0]).toMatchObject({ id: 'echo-tools', status: 'ERROR' })
    expect(tampered.list()[0]!.error).toContain('digest mismatch')
    expect(tampered.tools()).toHaveLength(0)

    const relaxed = new PluginHost({ pluginsDir: root, verifyLock: false })
    await relaxed.load()
    expect(relaxed.list()[0]).toMatchObject({ id: 'echo-tools', status: 'LOADED' })

    const noLockRoot = tempDir('nexmux-lock-missing-')
    writeEchoPlugin(noLockRoot)
    const missing = new PluginHost({ pluginsDir: noLockRoot, verifyLock: true })
    await missing.load()
    expect(missing.list()[0]).toMatchObject({ status: 'ERROR' })
    expect(missing.list()[0]!.error).toContain('lock')
  })
})

class FakeCounterStore implements DistributedCounterStore {
  readonly values = new Map<string, { used: number; expiresAt: number }>()
  failing = false

  async consume(input: { key: string; delta: number | string; windowMs: number; limit?: number }) {
    if (this.failing) throw new Error('database unavailable')
    const now = Date.now()
    const existing = this.values.get(input.key)
    const current = existing === undefined || existing.expiresAt <= now ? { used: 0, expiresAt: now + input.windowMs } : existing
    current.used += Number(input.delta)
    this.values.set(input.key, current)
    const limit = input.limit ?? Number.MAX_SAFE_INTEGER
    return {
      used: String(current.used),
      allowed: current.used <= limit,
      expiresAt: new Date(current.expiresAt).toISOString()
    }
  }
}

describe('DistributedRateLimiter', () => {
  it('enforces limits through the shared counter and isolates clients', async () => {
    const store = new FakeCounterStore()
    const metrics = new InMemoryPolicyMetrics()
    const limiter = new DistributedRateLimiter({ store, metrics, windowMs: 60_000 })
    const rules = [{ rateLimitRuleId: 'rl_1', name: 'rpm', status: 'ENABLED' as const, limitType: 'RPM' as const, limitValue: 2, scope: 'CLIENT' }]
    const first = await limiter.consume({ clientId: 'c1', points: 1 }, rules)
    const second = await limiter.consume({ clientId: 'c1', points: 1 }, rules)
    const third = await limiter.consume({ clientId: 'c1', points: 1 }, rules)
    expect(first.allowed).toBe(true)
    expect(second.allowed).toBe(true)
    expect(third).toMatchObject({ allowed: false, code: 'NMX_RATE_LIMITED', ruleId: 'rl_1', remaining: 0 })
    expect(third.retryAfterMs).toBeGreaterThan(0)
    const other = await limiter.consume({ clientId: 'c2', points: 1 }, rules)
    expect(other.allowed).toBe(true)
    expect(store.values.size).toBe(2)
    expect(limiter.degraded).toBe(false)
    expect(metrics.get('nexmux_rate_limit_rejections_total', { rule: 'rl_1', type: 'RPM', backend: 'database' })).toBe(1)
  })

  it('degrades to the local limiter on store failures and recovers after the window', async () => {
    const store = new FakeCounterStore()
    store.failing = true
    const metrics = new InMemoryPolicyMetrics()
    let current = new Date('2027-01-01T00:00:00.000Z')
    const limiter = new DistributedRateLimiter({
      store,
      metrics,
      windowMs: 60_000,
      recoveryMs: 5_000,
      now: () => current
    })
    const rules = [{ rateLimitRuleId: 'rl_2', name: 'rpm', status: 'ENABLED' as const, limitType: 'RPM' as const, limitValue: 1, scope: 'CLIENT' }]
    const first = await limiter.consume({ clientId: 'c1', points: 1 }, rules)
    expect(first.allowed).toBe(true)
    expect(limiter.degraded).toBe(true)
    const second = await limiter.consume({ clientId: 'c1', points: 1 }, rules)
    expect(second).toMatchObject({ allowed: false, code: 'NMX_RATE_LIMITED' })
    expect(metrics.get('nexmux_rate_limit_store_errors_total')).toBe(1)
    expect(metrics.get('nexmux_rate_limit_degraded_total')).toBe(1)
    expect(metrics.get('nexmux_rate_limit_fallback_total', { reason: 'circuit_open' })).toBe(1)

    // Local limiter is a fresh limiter after recovery; shared store succeeds again.
    store.failing = false
    current = new Date(current.getTime() + 6_000)
    limiter.resetDegradation()
    const recovered = await limiter.consume({ clientId: 'c1', points: 1 }, rules)
    expect(recovered.allowed).toBe(true)
    expect(limiter.degraded).toBe(false)
    expect(store.values.size).toBe(1)
  })

  it('loads external YAML data files declared in manifest into plugin context', async () => {
    const root = tempDir('nexmux-plugin-data-')
    const dir = join(root, 'catalog-plugin')
    mkdirSync(join(dir, 'providers'), { recursive: true })
    writeFileSync(
      join(dir, 'manifest.yaml'),
      stringify({
        schemaVersion: '1.0',
        id: 'catalog-plugin',
        name: 'Catalog Plugin',
        version: '1.0.0',
        kind: 'provider',
        entry: './plugin.mjs',
        data: { providers: './providers/*.yaml' }
      })
    )
    writeFileSync(
      join(dir, 'providers', 'a.yaml'),
      stringify({ schemaVersion: '1.0', providers: [{ code: 'vendor-a', name: 'Vendor A', baseUrl: 'https://a.local/v1', protocol: 'openai-chat' }] })
    )
    writeFileSync(
      join(dir, 'providers', 'b.yaml'),
      stringify({ schemaVersion: '1.0', providers: [{ code: 'vendor-b', name: 'Vendor B', baseUrl: 'https://b.local/v1', protocol: 'gemini' }] })
    )
    writeFileSync(
      join(dir, 'plugin.mjs'),
      `export function providerTemplates(context) {
  return (context.data.providers ?? []).flatMap((doc) => doc.providers ?? [])
}
`
    )
    const host = new PluginHost({ pluginsDir: root, verifyLock: false })
    await host.load()
    expect(host.providerTemplates()).toMatchObject([
      { code: 'vendor-a', name: 'Vendor A', baseUrl: 'https://a.local/v1', pluginId: 'catalog-plugin' },
      { code: 'vendor-b', name: 'Vendor B', protocol: 'gemini', pluginId: 'catalog-plugin' }
    ])
  })
})
