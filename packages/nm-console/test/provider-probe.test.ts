import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import {
  detectProtocolForUrl,
  discoverProviderModels,
  probeProviderModels,
  quickTestProvider
} from '../src/server/provider/service/provider-probe.js'

const originalPrivate = process.env.NEXMUX_ALLOW_PRIVATE_OUTBOUND_URLS

afterEach(() => {
  if (originalPrivate === undefined) delete process.env.NEXMUX_ALLOW_PRIVATE_OUTBOUND_URLS
  else process.env.NEXMUX_ALLOW_PRIVATE_OUTBOUND_URLS = originalPrivate
})

async function startMock(handler: (url: string, authorization: string | undefined) => { status: number; body?: unknown }): Promise<{ url: string; close: () => Promise<void>; calls: string[] }> {
  const calls: string[] = []
  const server = createServer((request, response) => {
    calls.push(`${request.method} ${request.url ?? ''}`)
    const auth = typeof request.headers.authorization === 'string' ? request.headers.authorization : undefined
    const result = handler(request.url ?? '', auth)
    response.writeHead(result.status, { 'content-type': 'application/json' })
    response.end(result.body === undefined ? '' : JSON.stringify(result.body))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

describe('provider probe', () => {
  it('discovers models through a real upstream /models call with the configured credential', async () => {
    process.env.NEXMUX_ALLOW_PRIVATE_OUTBOUND_URLS = 'true'
    const mock = await startMock((_url, authorization) =>
      authorization === 'Bearer sk-real'
        ? { status: 200, body: { data: [{ id: 'mock-model' }, { id: 'mock-model-fast' }] } }
        : { status: 401, body: { error: 'unauthorized' } }
    )
    try {
      const discovered = await discoverProviderModels({
        baseUrl: mock.url,
        protocol: 'openai-chat',
        apiKey: 'sk-real'
      })
      expect(discovered.items.map((item) => item.id)).toEqual(['mock-model', 'mock-model-fast'])
      expect(mock.calls).toEqual(['GET /v1/models'])

      const quick = await quickTestProvider({
        baseUrl: mock.url,
        protocol: 'openai-chat',
        apiKey: 'sk-real',
        model: 'mock-model'
      })
      expect(quick).toMatchObject({ ok: true, protocolOk: true, keyOk: true, modelOk: true })
      expect(quick.latencyMs).toBeGreaterThanOrEqual(0)

      const wrongKey = await quickTestProvider({
        baseUrl: mock.url,
        protocol: 'openai-chat',
        apiKey: 'sk-wrong',
        model: 'mock-model'
      })
      expect(wrongKey).toMatchObject({ ok: false, protocolOk: true, keyOk: false, modelOk: false })
      expect(wrongKey.detail).not.toContain('sk-wrong')
    } finally {
      await mock.close()
    }
  })

  it('rejects SSRF/private upstream URLs unless explicitly allowed', async () => {
    delete process.env.NEXMUX_ALLOW_PRIVATE_OUTBOUND_URLS
    const blocked = await probeProviderModels({
      baseUrl: 'http://169.254.169.254/latest',
      protocol: 'openai-chat',
      apiKey: 'sk-test'
    })
    expect(blocked).toMatchObject({ ok: false, protocolOk: false })
    expect(blocked.detail).toContain('安全策略')
    const quick = await quickTestProvider({
      baseUrl: 'http://169.254.169.254/latest',
      protocol: 'openai-chat',
      apiKey: 'sk-test',
      model: 'm'
    })
    expect(quick).toMatchObject({ ok: false, protocolOk: false })
    expect(detectProtocolForUrl('https://api.anthropic.com/v1')).toBe('anthropic-messages')
  })
})
