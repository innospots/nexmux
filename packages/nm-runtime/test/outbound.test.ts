import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { stringify } from 'yaml'
import { PluginHost, PluginHostError } from '../src/index.js'

const originalFetch = globalThis.fetch
const tempDirs: string[] = []

afterEach(() => {
  globalThis.fetch = originalFetch
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function writeFetchPlugin(): string {
  const root = mkdtempSync(join(tmpdir(), 'nexmux-outbound-'))
  tempDirs.push(root)
  const dir = join(root, 'outbound-plugin')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'manifest.yaml'),
    stringify({
      schemaVersion: '1.0',
      id: 'outbound-plugin',
      name: 'Outbound Plugin',
      version: '1.0.0',
      kind: 'tools',
      entry: './plugin.mjs',
      capabilities: ['tools']
    })
  )
  writeFileSync(
    join(dir, 'plugin.mjs'),
    `export function tools(context) {
  return [{
    name: 'fetch_url',
    inputSchema: { type: 'object', required: ['url'], properties: { url: { type: 'string' } } },
    async handler(args) {
      const response = await context.fetch(args.url)
      return { status: response.status, body: await response.text() }
    }
  }]
}
`
  )
  return root
}

describe('Plugin outbound fetch isolation', () => {
  it('enforces the outbound allowlist and blocks private/metadata URLs in plugin code', async () => {
    const pluginsDir = writeFetchPlugin()
    const calls: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return new Response('ok', { status: 200 })
    }) as typeof fetch
    const host = new PluginHost({
      pluginsDir,
      verifyLock: false,
      outboundAllowlist: ['api.allowed.local', '*.trusted.local']
    })
    await host.load()

    expect(await host.invokeTool('fetch_url', { url: 'https://api.allowed.local/data' })).toEqual({ status: 200, body: 'ok' })
    expect(await host.invokeTool('fetch_url', { url: 'https://eu.trusted.local/data' })).toEqual({ status: 200, body: 'ok' })
    expect(calls).toHaveLength(2)

    const deniedHost = await host.invokeTool('fetch_url', { url: 'https://evil.example.com/data' }).catch((error: unknown) => error)
    expect(deniedHost).toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_OUTBOUND_DENIED'
    )
    const privateUrl = await host.invokeTool('fetch_url', { url: 'http://127.0.0.1:6379/' }).catch((error: unknown) => error)
    expect((privateUrl as Error).message).toContain('Blocked outbound URL')
    const metadataUrl = await host.invokeTool('fetch_url', { url: 'http://169.254.169.254/latest/meta-data' }).catch((error: unknown) => error)
    expect((metadataUrl as Error).message).toContain('Blocked outbound URL')
    expect(calls).toHaveLength(2)
  })
})
