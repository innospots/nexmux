import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ComlinoApplication } from '@comlino/core/runtime'
import { appKeyHasherFromEnv, credentialCipherFromEnv, type ConfigSnapshot } from '@nexmux/nm-core'
import {
  mintNexmuxServiceToken,
  serviceTokenService,
  type UpstreamRequestOptions,
  type UpstreamTransport,
  type UpstreamTransportResponse
} from '@nexmux/nm-runtime'
import { createNexmuxGatewayApp } from '../src/server/app.js'

process.env.COMLINO_MASTER_KEY ??= Buffer.alloc(32, 51).toString('base64')
process.env.ADMIN_AUTH_KEY ??= Buffer.alloc(32, 52).toString('base64')

interface InjectResponse {
  statusCode: number
  body: string
  headers: Record<string, string | string[] | undefined>
  json: () => unknown
}
interface HttpInject {
  inject: (input: { method: string; url: string; payload?: unknown; headers?: Record<string, string> }) => Promise<InjectResponse>
}

const cipher = credentialCipherFromEnv()
const hasher = appKeyHasherFromEnv()
const appKey = hasher.generate()

function makeSnapshot(): ConfigSnapshot {
  return {
    snapshotHash: 'gateway-app-hash-1',
    generatedAt: new Date().toISOString(),
    providers: {
      prv_1: {
        providerId: 'prv_1',
        code: 'mock',
        name: 'Mock Provider',
        protocol: 'openai-chat',
        baseUrl: 'https://mock.local/v1',
        status: 'ENABLED',
        healthStatus: 'HEALTHY',
        available: true,
        advanced: null
      }
    },
    credentials: {
      pcr_1: {
        credentialId: 'pcr_1',
        providerId: 'prv_1',
        status: 'ENABLED',
        hint: null,
        secretEnvelope: cipher.encrypt('sk-upstream-gateway-secret').cipher,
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
        costPriceBookCode: null,
        costRate: null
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
          members: [{ providerModelId: 'pmd_1', weight: 100, priority: 0, order: 0, status: 'ENABLED' }]
        },
        currentRouteVersionId: 'rts_1'
      }
    },
    modelAliases: { general: 'rte_1' },
    clients: {
      clt_1: {
        clientId: 'clt_1',
        code: 'gw-gateway',
        name: 'Gateway Client',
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
    priceBooks: {},
    serviceSettings: { requestTimeoutMs: 2000 }
  } as unknown as ConfigSnapshot
}

const transportCalls: UpstreamRequestOptions[] = []
const transport: UpstreamTransport = {
  async send(request: UpstreamRequestOptions): Promise<UpstreamTransportResponse> {
    transportCalls.push(request)
    return {
      statusCode: 200,
      headers: { 'content-type': 'application/json' },
      body: Readable.from([
        Buffer.from(
          JSON.stringify({
            id: 'up-1',
            object: 'chat.completion',
            choices: [{ index: 0, message: { role: 'assistant', content: 'gateway app reply' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }
          })
        )
      ])
    }
  }
}

let app: ComlinoApplication
let http: HttpInject
let server: ReturnType<typeof createServer>
let consoleUrl: string
let tempDir: string
const snapshotRequests: Array<{ authorization?: string; ifNoneMatch?: string; subject?: string; applicationId?: string }> = []
let snapshotMode: 'ok' | 'etag' | 'failure' = 'ok'

function startConsoleMock(): Promise<string> {
  const snapshot = makeSnapshot()
  server = createServer((request: IncomingMessage, response: ServerResponse) => {
    if (request.method === 'GET' && request.url === '/api/internal/config/snapshot') {
      const authorization = typeof request.headers.authorization === 'string' ? request.headers.authorization : undefined
      const ifNoneMatch = typeof request.headers['if-none-match'] === 'string' ? request.headers['if-none-match'] : undefined
      let subject: string | undefined
      let applicationId: string | undefined
      if (authorization?.startsWith('Bearer ')) {
        try {
          const payload = serviceTokenService().verifyAndDecode(authorization.slice(7))
          subject = payload.sub
          applicationId = payload.applicationId
        } catch {
          // invalid token -> 401
        }
      }
      snapshotRequests.push({ authorization, ifNoneMatch, subject, applicationId })
      if (subject !== 'nexmux.runtime' || applicationId !== 'nexmux-console') {
        response.writeHead(401, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: 'unauthorized' }))
        return
      }
      if (snapshotMode === 'failure') {
        response.writeHead(500)
        response.end('boom')
        return
      }
      if (ifNoneMatch === `"${snapshot.snapshotHash}"` || snapshotMode === 'etag') {
        response.writeHead(304, { etag: `"${snapshot.snapshotHash}"` })
        response.end()
        return
      }
      response.writeHead(200, { 'content-type': 'application/json', etag: `"${snapshot.snapshotHash}"` })
      response.end(JSON.stringify(snapshot))
      return
    }
    response.writeHead(404)
    response.end('not found')
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address === null || typeof address === 'string') throw new Error('unexpected address')
      resolve(`http://127.0.0.1:${address.port}`)
    })
  })
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'nexmux-gateway-app-'))
  consoleUrl = await startConsoleMock()
  app = await createNexmuxGatewayApp({
    listen: false,
    profile: 'dev',
    consoleUrl,
    consoleAppId: 'nexmux-console',
    transport,
    snapshotRefreshMs: 0,
    disableRequestLog: true,
    detailLogDir: join(tempDir, 'detail-logs'),
    configOverrides: { database: { connection: { filename: join(tempDir, 'gateway.sqlite') } } }
  })
  await app.start()
  http = app.ctx.get('http') as unknown as HttpInject
})

afterAll(async () => {
  await app.stop()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  rmSync(tempDir, { recursive: true, force: true })
})

describe('Nexmux Gateway application', () => {
  it('loads the config snapshot over HTTP with a minted service token and serves /v1 routes', async () => {
    expect(snapshotRequests.length).toBeGreaterThanOrEqual(1)
    expect(snapshotRequests[0]).toMatchObject({ subject: 'nexmux.runtime', applicationId: 'nexmux-console' })

    const ready = await http.inject({ method: 'GET', url: '/readyz' })
    expect(ready.statusCode).toBe(200)
    expect(JSON.parse(ready.body)).toMatchObject({ status: 'ready', checks: { snapshot: true } })

    const models = await http.inject({
      method: 'GET',
      url: '/v1/models',
      headers: { authorization: `Bearer ${appKey.plaintext}` }
    })
    expect(models.statusCode).toBe(200)
    expect(JSON.parse(models.body)).toMatchObject({ object: 'list', data: [{ id: 'general' }] })

    const completion = await http.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { authorization: `Bearer ${appKey.plaintext}` },
      payload: { model: 'general', messages: [{ role: 'user', content: 'hello' }] }
    })
    expect(completion.statusCode).toBe(200)
    expect(JSON.parse(completion.body)).toMatchObject({
      object: 'chat.completion',
      choices: [{ index: 0, message: { role: 'assistant', content: 'gateway app reply' } }]
    })
    expect(transportCalls.at(-1)?.url).toBe('https://mock.local/v1/chat/completions')
    expect(transportCalls.at(-1)?.headers?.authorization).toBe('Bearer sk-upstream-gateway-secret')

    const unauthorized = await http.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      payload: { model: 'general', messages: [{ role: 'user', content: 'hello' }] }
    })
    expect(unauthorized.statusCode).toBe(401)
    expect(JSON.parse(unauthorized.body)).toMatchObject({ error: { code: 'NMX_AUTH_INVALID' } })

    const metrics = await http.inject({ method: 'GET', url: '/metrics' })
    expect(metrics.statusCode).toBe(200)
    expect(metrics.body).toContain('nexmux_gateway_requests_total')
  })

  it('keeps serving from the last good snapshot when the console snapshot refresh fails', async () => {
    snapshotMode = 'failure'
    const service = app.ctx.get('nexmux.runtime.gateway') as { refreshSnapshot: () => Promise<unknown> }
    await expect(service.refreshSnapshot()).rejects.toThrow()
    const completion = await http.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { authorization: `Bearer ${appKey.plaintext}` },
      payload: { model: 'general', messages: [{ role: 'user', content: 'still works' }] }
    })
    expect(completion.statusCode).toBe(200)
    expect(JSON.parse(completion.body).choices[0].message.content).toBe('gateway app reply')
    snapshotMode = 'ok'
    const refreshed = await service.refreshSnapshot()
    expect(refreshed).toBeTruthy()
  })

  it('mints service tokens compatible with the console auth provider helper', () => {
    const token = mintNexmuxServiceToken({ subject: 'nexmux.runtime', applicationId: 'nexmux-console' })
    const payload = serviceTokenService().verifyAndDecode(token)
    expect(payload).toMatchObject({ sub: 'nexmux.runtime', applicationId: 'nexmux-console', kind: 'service' })
  })
})
