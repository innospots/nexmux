import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { stringify } from 'yaml'
import { AppKeySecretHasher, CredentialCipher, type ConfigSnapshot } from '@nexmux/nm-core'
import {
  GatewayService,
  PluginHost,
  PluginHostError,
  RuntimeTelemetry,
  SnapshotManager,
  type UpstreamRequestOptions,
  type UpstreamTransport,
  type UpstreamTransportResponse
} from '../src/index.js'

const tempDirs: string[] = []

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function writeAdapterPlugin(root: string, options: { prepareBody?: string } = {}): string {
  const dir = join(root, 'acme-adapters')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'manifest.yaml'),
    stringify({
      schemaVersion: '1.0',
      id: 'acme-adapters',
      name: 'Acme Adapters',
      version: '1.0.0',
      kind: 'provider',
      entry: './plugin.mjs',
      capabilities: ['provider-adapters', 'provider-templates']
    })
  )
  const prepare =
    options.prepareBody ??
    `return {
      headers: { 'x-acme-key': input.credential.secret },
      removeHeaders: ['authorization'],
      query: { 'api-version': '2027-01-01' },
      body: { metadata: { tenant: input.provider.code ?? 'unknown' } }
    }`
  writeFileSync(
    join(dir, 'plugin.mjs'),
    `export function adapters() {
  return [{
    id: 'acme-special',
    protocols: ['acme-special'],
    upstreamProtocol: 'openai-chat',
    prepareRequest(input) {
      ${prepare}
    }
  }]
}
export function providerTemplates() {
  return [{ code: 'acme', name: 'Acme', baseUrl: 'https://acme.local/v1', protocol: 'acme-special', adapterId: 'acme-special', models: ['acme-1'] }]
}
`
  )
  return dir
}

const cipher = new CredentialCipher(Buffer.alloc(32, 9))
const hasher = new AppKeySecretHasher('adapter-test-pepper-0123456789')
const appKey = hasher.generate()

class MockTransport implements UpstreamTransport {
  readonly calls: UpstreamRequestOptions[] = []

  async send(request: UpstreamRequestOptions): Promise<UpstreamTransportResponse> {
    this.calls.push(request)
    const payload = JSON.stringify({
      id: 'upstream-1',
      object: 'chat.completion',
      choices: [{ index: 0, message: { role: 'assistant', content: 'adapted ok' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
    })
    return {
      statusCode: 200,
      headers: { 'content-type': 'application/json' },
      body: Readable.from([Buffer.from(payload)])
    }
  }
}

function makeSnapshot(provider: Record<string, unknown>): ConfigSnapshot {
  return {
    snapshotHash: 'hash-adapter',
    generatedAt: new Date().toISOString(),
    providers: { prv_1: provider },
    credentials: {
      pcr_1: {
        credentialId: 'pcr_1',
        providerId: 'prv_1',
        status: 'ENABLED',
        hint: null,
        secretEnvelope: cipher.encrypt('sk-upstream-secret-0001').cipher,
        weight: 100,
        priority: null,
        keyVersion: 1
      }
    },
    providerModels: {
      pmd_1: {
        providerModelId: 'pmd_1',
        providerId: 'prv_1',
        upstreamModelId: 'mock-model',
        modelFamily: 'mock:mock-model',
        enabled: true,
        config: null,
        costPriceBookCode: 'cost-book',
        costRate: 1
      }
    },
    routes: {
      rte_1: {
        routeId: 'rte_1',
        code: 'general',
        alias: 'general',
        status: 'ENABLED',
        strategy: 'FIXED',
        path: '/v1/chat/completions',
        protocol: 'openai-chat',
        operation: 'chat.completions',
        config: {
          members: [{ providerModelId: 'pmd_1', weight: 100, priority: 0, order: 0, status: 'ENABLED' }],
          pricing: { sellPriceBookCode: 'sell-book' }
        },
        currentRouteVersionId: 'rts_1'
      }
    },
    modelAliases: { general: 'rte_1' },
    clients: {
      clt_1: {
        clientId: 'clt_1',
        code: 'gw-1',
        name: 'Gateway 1',
        status: 'ENABLED',
        expiresAt: null,
        externalProtocols: ['openai-chat'],
        externalPath: null,
        allowModelList: true,
        config: {
          routeGrants: [{ routeId: 'rte_1', routeCode: 'general', enabled: true }],
          quotaRules: [],
          rateLimitRules: []
        }
      }
    },
    appKeys: {
      cak_1: {
        appKeyId: 'cak_1',
        clientId: 'clt_1',
        status: 'ACTIVE',
        secretHash: appKey.secretHash,
        secretVersion: 1,
        expiresAt: null
      }
    },
    priceBooks: {
      pbr_cost: {
        priceBookId: 'pbr_cost',
        code: 'cost-book',
        purpose: 'COST',
        version: 1,
        currency: 'USD',
        effectiveAt: null,
        tiers: [{ upto: null, input: '2', output: '8', cacheRead: null, cacheWrite: null }],
        timeRules: []
      },
      pbr_sell: {
        priceBookId: 'pbr_sell',
        code: 'sell-book',
        purpose: 'SELL',
        version: 1,
        currency: 'USD',
        effectiveAt: null,
        tiers: [{ upto: null, input: '4', output: '16', cacheRead: null, cacheWrite: null }],
        timeRules: []
      }
    },
    serviceSettings: { requestTimeoutMs: 1000, upstreamConnectTimeoutMs: 500 }
  } as unknown as ConfigSnapshot
}

function adapterHost(pluginHost: PluginHost) {
  return {
    resolve: (key: string) => pluginHost.resolveProviderAdapter(key),
    prepare: (input: {
      protocol: string
      operation: string
      provider: { code?: string; name?: string; protocol: string; baseUrl: string; advanced?: Record<string, unknown> }
      credential: { secret: string }
      upstreamProtocol: 'openai-chat' | 'openai-responses' | 'anthropic-messages' | 'gemini'
      request: { url: string; headers: Record<string, string>; body: Record<string, unknown> }
    }) =>
      pluginHost.prepareProviderRequest(input.protocol, {
        protocol: input.protocol,
        operation: input.operation,
        provider: input.provider,
        credential: input.credential,
        upstreamProtocol: input.upstreamProtocol,
        request: input.request
      })
  }
}

async function createGateway(pluginHost: PluginHost, provider: Record<string, unknown>) {
  const snapshot = makeSnapshot(provider)
  const manager = new SnapshotManager({ source: { get: async () => snapshot } })
  await manager.refresh()
  const transport = new MockTransport()
  const service = new GatewayService({
    snapshotManager: manager,
    transport,
    telemetry: new RuntimeTelemetry(),
    cipher,
    appKeyHasher: hasher,
    providerAdapters: adapterHost(pluginHost)
  })
  return { service, transport }
}

const authHeaders = { authorization: `Bearer ${appKey.plaintext}` }
const chatBody = { model: 'general', messages: [{ role: 'user', content: 'hi' }] }

describe('Plugin provider adapters', () => {
  it('loads adapters, resolves/prepares requests and invalidates them when disabled', async () => {
    const root = tempDir('nexmux-adapter-')
    writeAdapterPlugin(root)
    const host = new PluginHost({ pluginsDir: root, verifyLock: false })
    await host.load()

    expect(host.list()[0]).toMatchObject({ id: 'acme-adapters', status: 'LOADED', adapters: 1 })
    expect(host.providerAdapters()).toMatchObject([
      { pluginId: 'acme-adapters', id: 'acme-special', qualifiedId: 'acme-adapters:acme-special', protocols: ['acme-special'], active: true }
    ])
    expect(host.resolveProviderAdapter('ACME-SPECIAL')).toEqual({
      pluginId: 'acme-adapters',
      adapterId: 'acme-special',
      upstreamProtocol: 'openai-chat'
    })

    const patch = await host.prepareProviderRequest('acme-special', {
      protocol: 'acme-special',
      operation: 'chat.completions',
      provider: { code: 'acme', protocol: 'acme-special', baseUrl: 'https://acme.local/v1' },
      credential: { secret: 'sk-acme-secret' },
      upstreamProtocol: 'openai-chat',
      request: { url: 'https://acme.local/v1/chat/completions', headers: { authorization: 'Bearer sk-acme-secret' }, body: { model: 'm' } }
    })
    expect(patch).toEqual({
      headers: { 'x-acme-key': 'sk-acme-secret' },
      removeHeaders: ['authorization'],
      query: { 'api-version': '2027-01-01' },
      body: { metadata: { tenant: 'acme' } }
    })

    await host.diagnostics('acme-adapters')
    const diagnostics = await host.diagnostics('acme-adapters')
    expect(diagnostics).toMatchObject({
      plugins: [{ id: 'acme-adapters', adapters: [{ id: 'acme-special', protocols: ['acme-special'], active: true }] }]
    })

    await host.setStatus('acme-adapters', 'DISABLED')
    expect(host.resolveProviderAdapter('acme-special')).toBeUndefined()
    expect(host.providerAdapters()).toMatchObject([{ id: 'acme-special', active: false }])
    expect(await host.prepareProviderRequest('acme-special', {} as never)).toBeNull()
  })

  it('validates adapter patches, enforces timeout and redacts credentials from errors', async () => {
    const invalidRoot = tempDir('nexmux-adapter-invalid-')
    writeAdapterPlugin(invalidRoot, { prepareBody: "return { url: 'file:///etc/passwd' }" })
    const invalidHost = new PluginHost({ pluginsDir: invalidRoot, verifyLock: false })
    await invalidHost.load()
    await expect(
      invalidHost.prepareProviderRequest('acme-special', {
        protocol: 'acme-special',
        operation: 'chat.completions',
        provider: { protocol: 'acme-special', baseUrl: 'https://acme.local/v1' },
        credential: { secret: 'sk-secret-value' },
        upstreamProtocol: 'openai-chat',
        request: { url: 'https://acme.local/v1/chat/completions', headers: {}, body: {} }
      })
    ).rejects.toSatisfy((error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_ADAPTER_INVALID')

    const failingRoot = tempDir('nexmux-adapter-failing-')
    writeAdapterPlugin(failingRoot, {
      prepareBody: "throw new Error('auth failed for secret sk-secret-value and ' + input.credential.secret)"
    })
    const failingHost = new PluginHost({ pluginsDir: failingRoot, verifyLock: false })
    await failingHost.load()
    const failed = await failingHost
      .prepareProviderRequest('acme-special', {
        protocol: 'acme-special',
        operation: 'chat.completions',
        provider: { protocol: 'acme-special', baseUrl: 'https://acme.local/v1' },
        credential: { secret: 'sk-secret-value' },
        upstreamProtocol: 'openai-chat',
        request: { url: 'https://acme.local/v1/chat/completions', headers: {}, body: {} }
      })
      .catch((error: unknown) => error)
    expect(failed).toSatisfy((error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_ADAPTER_FAILED')
    expect((failed as Error).message).not.toContain('sk-secret-value')
    expect((failed as Error).message).toContain('[REDACTED]')

    // Same failing adapter opens its circuit after the configured threshold; core callers see a typed failure.
    const circuitHost = new PluginHost({ pluginsDir: failingRoot, verifyLock: false, hookFailureThreshold: 1 })
    await circuitHost.load()
    const adapterInput = {
      protocol: 'acme-special',
      operation: 'chat.completions',
      provider: { protocol: 'acme-special', baseUrl: 'https://acme.local/v1' },
      credential: { secret: 'sk-secret-value' },
      upstreamProtocol: 'openai-chat' as const,
      request: { url: 'https://acme.local/v1/chat/completions', headers: {}, body: {} }
    }
    await expect(circuitHost.prepareProviderRequest('acme-special', adapterInput)).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_ADAPTER_FAILED'
    )
    await expect(circuitHost.prepareProviderRequest('acme-special', adapterInput)).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_HOOK_CIRCUIT_OPEN'
    )
    expect(circuitHost.hookStats('acme-adapters').find((item) => item.hook === 'adapter:acme-special')?.circuitOpen).toBe(true)

    const slowRoot = tempDir('nexmux-adapter-slow-')
    writeAdapterPlugin(slowRoot, { prepareBody: "return new Promise(() => {})" })
    const slowHost = new PluginHost({ pluginsDir: slowRoot, verifyLock: false, adapterTimeoutMs: 20 })
    await slowHost.load()
    await expect(
      slowHost.prepareProviderRequest('acme-special', {
        protocol: 'acme-special',
        operation: 'chat.completions',
        provider: { protocol: 'acme-special', baseUrl: 'https://acme.local/v1' },
        credential: { secret: 'sk-secret-value' },
        upstreamProtocol: 'openai-chat',
        request: { url: 'https://acme.local/v1/chat/completions', headers: {}, body: {} }
      })
    ).rejects.toSatisfy((error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_ADAPTER_TIMEOUT')
  })

  it('diagnoses existing providers when their adapter plugin is disabled', async () => {
    const root = tempDir('nexmux-adapter-diag-')
    writeAdapterPlugin(root)
    const host = new PluginHost({ pluginsDir: root, verifyLock: false })
    await host.load()

    const providers = [
      { code: 'acme', name: 'Acme', protocol: 'acme-special', adapterId: 'acme-special', sourceTemplate: 'acme' },
      { code: 'openai', name: 'OpenAI', protocol: 'openai-chat', adapterId: 'openai-chat', sourceTemplate: 'openai' }
    ]
    const active = host.providerAdapterDiagnostics(providers) as {
      checked: number
      unavailable: number
      missingProviders: string[]
      items: Array<{ code: string; available: boolean; source: string }>
    }
    expect(active).toMatchObject({ checked: 2, unavailable: 0, missingProviders: [] })
    expect(active.items).toMatchObject([
      { code: 'acme', available: true, source: 'plugin' },
      { code: 'openai', available: true, source: 'builtin' }
    ])

    await host.setStatus('acme-adapters', 'DISABLED')
    const missing = host.providerAdapterDiagnostics(providers) as {
      checked: number
      unavailable: number
      missingProviders: string[]
      missingProtocols: string[]
      items: Array<{ code: string; available: boolean; source: string; reason?: string }>
    }
    expect(missing).toMatchObject({
      checked: 2,
      unavailable: 1,
      missingProviders: ['acme'],
      missingProtocols: ['acme-special']
    })
    expect(missing.items[0]).toMatchObject({ code: 'acme', available: false, source: 'missing' })
    expect(missing.items[0]?.reason).toContain('unavailable')
  })

  it('routes gateway requests through plugin adapters and rejects them after disable', async () => {
    const root = tempDir('nexmux-adapter-gw-')
    writeAdapterPlugin(root)
    const pluginHost = new PluginHost({ pluginsDir: root, verifyLock: false })
    await pluginHost.load()
    const { service, transport } = await createGateway(pluginHost, {
      providerId: 'prv_1',
      code: 'acme',
      name: 'Acme',
      protocol: 'acme-special',
      baseUrl: 'https://acme.local/v1',
      status: 'ENABLED',
      healthStatus: 'HEALTHY',
      available: true,
      advanced: { adapterId: 'acme-special' }
    })

    const ok = await service.handleChat({ headers: authHeaders, body: chatBody, requestId: 'req-adapter-1', requestPath: '/v1/chat/completions' })
    expect(ok.statusCode).toBe(200)
    expect(transport.calls).toHaveLength(1)
    expect(transport.calls[0]?.url).toBe('https://acme.local/v1/chat/completions?api-version=2027-01-01')
    expect(transport.calls[0]?.headers).toMatchObject({ 'x-acme-key': 'sk-upstream-secret-0001' })
    expect(transport.calls[0]?.headers?.['authorization']).toBeUndefined()
    const sentBody = JSON.parse(String(transport.calls[0]?.body)) as Record<string, unknown>
    expect(sentBody.metadata).toEqual({ tenant: 'acme' })

    await pluginHost.setStatus('acme-adapters', 'DISABLED')
    const rejected = await service.handleChat({ headers: authHeaders, body: chatBody, requestId: 'req-adapter-2', requestPath: '/v1/chat/completions' })
    expect(rejected.statusCode).toBe(503)
    expect(transport.calls).toHaveLength(1)
    expect(JSON.parse(String(rejected.body))).toMatchObject({ error: { code: 'NMX_NO_AVAILABLE_MEMBER' } })
  })

  it('loads the official default-providers YAML catalog with locked azure adapter', async () => {
    const pluginsDir = fileURLToPath(new URL('../../../plugins', import.meta.url))
    const pluginHost = new PluginHost({ pluginsDir, verifyLock: true })
    await pluginHost.load()
    expect(pluginHost.list().find((item) => item.id === 'default-providers')).toMatchObject({ status: 'LOADED', adapters: 1 })
    expect(pluginHost.providerTemplates().find((item) => item.code === 'azure')).toMatchObject({
      protocol: 'openai-chat',
      adapterId: 'azure-openai'
    })
    expect(pluginHost.resolveProviderAdapter('azure-openai')).toMatchObject({
      pluginId: 'default-providers',
      adapterId: 'azure-openai',
      upstreamProtocol: 'openai-chat'
    })
    const { service, transport } = await createGateway(pluginHost, {
      providerId: 'prv_1',
      code: 'azure',
      name: 'Azure OpenAI',
      protocol: 'openai-chat',
      baseUrl: 'https://acme.openai.azure.com/openai/v1',
      status: 'ENABLED',
      healthStatus: 'HEALTHY',
      available: true,
      advanced: { adapterId: 'azure-openai' }
    })
    const response = await service.handleChat({ headers: authHeaders, body: chatBody, requestId: 'req-azure-1', requestPath: '/v1/chat/completions' })
    expect(response.statusCode).toBe(200)
    expect(transport.calls[0]?.headers).toMatchObject({ 'api-key': 'sk-upstream-secret-0001' })
    expect(transport.calls[0]?.headers?.['authorization']).toBeUndefined()
  })
})
