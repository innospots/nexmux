import { mkdtempSync, rmSync } from 'node:fs'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MetricAggregateService } from '@nexmux/nm-core'
import type { ComlinoApplication } from '@comlino/core/runtime'
import type { AuditService, IamService, IdentityService } from '@comlino/console'
import { createNexmuxConsoleApp } from '../src/server/app.js'
import { bootstrapNexmuxAdmin } from '../src/server/bootstrap.js'
import { migrateNexmuxDatabase } from '../src/server/migrate.js'
import type { UpstreamRequestOptions, UpstreamTransport, UpstreamTransportResponse } from '@nexmux/nm-runtime'
import { NEXMUX_RUNTIME_PRINCIPAL, mintNexmuxServiceToken } from '../src/server/service-auth.js'
import {
  runNexmuxAlertEvaluation,
  runNexmuxCostReconciliation,
  runNexmuxDetailCleanup,
  runNexmuxQuotaCounterReconcile,
  runNexmuxRollup,
  runNexmuxRollupReconcile,
  runNexmuxStreamUsageAudit
} from '../src/server/jobs.js'

process.env.COMLINO_MASTER_KEY ??= Buffer.alloc(32, 21).toString('base64')
process.env.ADMIN_AUTH_KEY ??= Buffer.alloc(32, 22).toString('base64')

interface InjectResponse {
  statusCode: number
  body: string
  headers: Record<string, string | string[] | undefined>
  json: () => unknown
}

interface HttpInject {
  inject: (input: {
    method: string
    url: string
    payload?: unknown
    headers?: Record<string, string>
  }) => Promise<InjectResponse>
}

let app: ComlinoApplication
let http: HttpInject
let tempDir: string
let adminToken: string
let adminId: string
let adminSessionCookie: string
let adminCsrfToken: string
let runtimeMode: 'json' | 'sse' = 'json'
let appKeyPlaintext = ''
let detailLogDir = ''
const transportCalls: UpstreamRequestOptions[] = []
const runtimeTransport: UpstreamTransport = {
  async send(request: UpstreamRequestOptions): Promise<UpstreamTransportResponse> {
    transportCalls.push(request)
    if (runtimeMode === 'sse') {
      return {
        statusCode: 200,
        headers: { 'content-type': 'text/event-stream' },
        body: Readable.from([
          Buffer.from('data: {"id":"up","choices":[{"index":0,"delta":{"content":"stream-ok"}}]}\n\n'),
          Buffer.from('data: {"id":"up","choices":[],"usage":{"prompt_tokens":12,"completion_tokens":4,"total_tokens":16}}\n\n'),
          Buffer.from('data: [DONE]\n\n')
        ])
      }
    }
    return {
      statusCode: 200,
      headers: { 'content-type': 'application/json' },
      body: Readable.from([
        Buffer.from(
          JSON.stringify({
            id: 'up-1',
            object: 'chat.completion',
            choices: [{ index: 0, message: { role: 'assistant', content: 'console mock reply' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 }
          })
        )
      ])
    }
  }
}

function unwrap<T>(response: InjectResponse): T {
  const body = JSON.parse(response.body) as { success?: boolean; data?: T } & T
  return (body && typeof body === 'object' && body.success === true && 'data' in body ? body.data : body) as T
}

async function login(username: string, password: string): Promise<{ token: string; response: InjectResponse }> {
  const response = await http.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username, password }
  })
  expect(response.statusCode).toBe(200)
  const data = unwrap<{ token: string }>(response)
  expect(data.token).toBeTruthy()
  return { token: data.token, response }
}

function cookieFrom(response: InjectResponse, name: string): string {
  const raw = response.headers['set-cookie']
  const values = Array.isArray(raw) ? raw : raw === undefined ? [] : [String(raw)]
  const entry = values.find((value) => value.startsWith(`${name}=`))
  return entry === undefined ? '' : entry.split(';')[0]!.slice(name.length + 1)
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'nexmux-console-app-'))
  detailLogDir = join(tempDir, 'detail-logs')
  process.env.NEXMUX_DETAIL_LOG_DIR = detailLogDir
  const filename = join(tempDir, 'console.sqlite')
  const configOverrides = { database: { connection: { filename } } }
  await migrateNexmuxDatabase({ profile: 'dev', configOverrides })
  app = await createNexmuxConsoleApp({
    listen: false,
    profile: 'dev',
    configOverrides,
    runtime: { transport: runtimeTransport, policyOptions: { retry: { maxAttempts: 1 } } }
  })
  await app.start()
  await bootstrapNexmuxAdmin(app, { dev: true })
  http = app.ctx.get('http') as unknown as HttpInject

  const loggedIn = await login('admin', 'pactor123')
  adminToken = loggedIn.token
  adminSessionCookie = cookieFrom(loggedIn.response, 'nexmux_admin_session')
  adminCsrfToken = cookieFrom(loggedIn.response, 'nexmux_admin_csrf')
  const identity = app.ctx.get('identity') as IdentityService
  adminId = (await identity.listUsers()).find((user) => user.username === 'admin')?.id ?? ''
})

afterAll(async () => {
  await app.stop()
  rmSync(tempDir, { recursive: true, force: true })
})

describe('Nexmux Console application (Admin preset + embedded runtime)', () => {
  it('starts with database, security and both Nexmux extensions in ready phase', async () => {
    const diagnostics = await app.diagnostics()
    expect(diagnostics.applicationId).toBe('nexmux-console')
    expect(diagnostics.realm).toBe('admin')
    expect(diagnostics.phase).toBe('ready')
    const ids = diagnostics.components.map((component) => component.id)
    expect(ids).toEqual(expect.arrayContaining(['extension:nexmux.core', 'extension:nexmux.console']))
    expect(ids).toEqual(expect.arrayContaining(['core.security']))
    expect(ids).not.toContain('console.sqlite')
  })

  it('serves health, readiness, sitemap and system pages with framework IAM pages', async () => {
    const health = await http.inject({ method: 'GET', url: '/healthz' })
    expect(health.statusCode).toBe(200)
    const ready = await http.inject({ method: 'GET', url: '/readyz' })
    expect(ready.statusCode).toBe(200)
    expect(unwrap<{ status: string; checks: { database: boolean } }>(ready)).toMatchObject({
      status: 'ready',
      checks: { database: true }
    })

    const sitemapResponse = await http.inject({
      method: 'GET',
      url: '/api/sitemap',
      headers: { authorization: `Bearer ${adminToken}` }
    })
    expect(sitemapResponse.statusCode).toBe(200)
    const sitemap = unwrap<{
      layout: string
      pages: Array<{ id: string; path: string }>
      menus: Array<{ id: string; title?: string; pageId?: string; children?: Array<{ id: string; pageId?: string; path?: string }> }>
      auth: { loginPath: string }
    }>(sitemapResponse)
    expect(sitemap.layout).toBe('admin')
    expect(sitemap.auth.loginPath).toBe('/login')
    expect(sitemap.pages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'nexmux.console:dashboard', path: '/console' }),
        expect.objectContaining({ id: 'nexmux.console:provider-list', path: '/console/providers' }),
        expect.objectContaining({ id: 'nexmux.console:route-list', path: '/console/routes' }),
        expect.objectContaining({ id: 'nexmux.console:route-monitor', path: '/console/route-monitor' }),
        expect.objectContaining({ id: 'nexmux.console:provider-detail', path: '/console/providers/:code' }),
        expect.objectContaining({ id: 'nexmux.console:client-list', path: '/console/gateways' }),
        expect.objectContaining({ id: 'nexmux.console:plugin-center', path: '/console/plugins' }),
        expect.objectContaining({ id: 'nexmux.console:plugin-diagnostics', path: '/console/plugins/:id' }),
        expect.objectContaining({ id: 'nexmux.console:price-books', path: '/console/price-books' }),
        expect.objectContaining({ id: 'nexmux.console:alerts', path: '/console/alerts' }),
        expect.objectContaining({ id: 'nexmux.console:cost-reconciliation', path: '/console/cost-reconciliation' }),
        expect.objectContaining({ id: 'appearance-settings', path: '/console/appearance-settings' }),
        expect.objectContaining({ id: 'profile', path: '/console/profile' })
      ])
    )
    const systemMenu = sitemap.menus.find((menu) => menu.id === 'system')
    expect(systemMenu?.title).toBe('系统')
    expect(systemMenu?.children?.map((item) => item.pageId)).toEqual([
      'comlino.console.users',
      'comlino.console.iam',
      'comlino.console.login-audit',
      'comlino.console.audit',
      'appearance-settings',
      'nexmux.console:plugin-center'
    ])
    expect(sitemap.menus.map((menu) => menu.id)).not.toContain('debug')
    const pluginCenterPage = await http.inject({
      method: 'GET',
      url: '/api/pages/nexmux.console:plugin-center',
      headers: { authorization: `Bearer ${adminToken}` }
    })
    expect(pluginCenterPage.statusCode).toBe(200)
    const pluginCenterPageBody = JSON.parse(pluginCenterPage.body) as Record<string, unknown>
    expect(JSON.stringify(pluginCenterPageBody)).toContain('PluginCenter')
    const anonymousPluginCenter = await http.inject({ method: 'GET', url: '/api/pages/nexmux.console:plugin-center' })
    expect(anonymousPluginCenter.statusCode).toBeGreaterThanOrEqual(401)
  })

  it('enforces authentication, permissions and audit for console endpoints', async () => {
    const anonymous = await http.inject({ method: 'GET', url: '/api/d/providers' })
    expect(anonymous.statusCode).toBe(401)

    const providers = await http.inject({
      method: 'GET',
      url: '/api/d/providers',
      headers: { authorization: `Bearer ${adminToken}` }
    })
    expect(providers.statusCode).toBe(200)
    const providerBody = unwrap<{ items: unknown[]; filters: unknown }>(providers)
    expect(Array.isArray(providerBody.items)).toBe(true)
    expect(providerBody.filters).toBeTruthy()

    const created = await http.inject({
      method: 'POST',
      url: '/api/d/ops/provider-create',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        displayName: 'Admin OpenAI',
        providerCode: 'admin-openai',
        baseUrl: 'https://api.openai.com/v1',
        defaultProtocol: 'openai-chat',
        apiKey: 'sk-admin-secret-999999',
        models: ['gpt-4o-mini']
      }
    })
    expect(created.statusCode).toBe(200)
    const createdBody = unwrap<{ code: string; keyStatus: string; maskedKey: string }>(created)
    expect(createdBody).toMatchObject({ code: 'admin-openai', keyStatus: 'configured' })
    expect(JSON.stringify(createdBody)).not.toContain('sk-admin-secret-999999')

    const audit = app.ctx.get('audit') as AuditService
    const operations = await audit.listOperations({ actorId: adminId, action: 'nexmux.provider.create' })
    expect(operations.total).toBeGreaterThanOrEqual(1)
    expect(operations.items[0]).toMatchObject({ action: 'nexmux.provider.create', success: true })

    const identity = app.ctx.get('identity') as IdentityService
    const iam = app.ctx.get('iam') as IamService
    const viewerRole = await iam.createRole({ code: 'provider_readonly', name: '供应商只读' })
    await iam.setGrants(viewerRole.id, [{ resourceKey: 'nexmux.console.provider:view' }])
    const viewer = await identity.register({ username: 'viewer', password: 'ViewerPass123!', displayName: 'Viewer' })
    await iam.createBinding({ roleId: viewerRole.id, subjectType: 'user', subjectId: viewer.id, scope: { type: 'system' } })
    const viewerLogin = await login('viewer', 'ViewerPass123!')

    const viewerList = await http.inject({
      method: 'GET',
      url: '/api/d/providers',
      headers: { authorization: `Bearer ${viewerLogin.token}` }
    })
    expect(viewerList.statusCode).toBe(200)
    const viewerCreate = await http.inject({
      method: 'POST',
      url: '/api/d/ops/provider-create',
      headers: { authorization: `Bearer ${viewerLogin.token}` },
      payload: { displayName: 'Nope', providerCode: 'nope', baseUrl: 'https://example.com/v1' }
    })
    expect(viewerCreate.statusCode).toBe(403)
    const viewerLogs = await http.inject({
      method: 'GET',
      url: '/api/d/call-logs',
      headers: { authorization: `Bearer ${viewerLogin.token}` }
    })
    expect(viewerLogs.statusCode).toBe(403)
  })

  it('serves internal config snapshots only to the bound service principal and supports ETag/304', async () => {
    const anonymous = await http.inject({ method: 'GET', url: '/api/internal/config/snapshot' })
    expect([401, 403]).toContain(anonymous.statusCode)
    const adminWithout = await http.inject({
      method: 'GET',
      url: '/api/internal/config/snapshot',
      headers: { authorization: `Bearer ${adminToken}` }
    })
    expect(adminWithout.statusCode).toBe(403)

    const serviceToken = mintNexmuxServiceToken({ subject: NEXMUX_RUNTIME_PRINCIPAL, applicationId: 'nexmux-console' })
    const unboundToken = mintNexmuxServiceToken({ subject: 'other.service', applicationId: 'nexmux-console' })
    const unbound = await http.inject({
      method: 'GET',
      url: '/api/internal/config/snapshot',
      headers: { authorization: `Bearer ${unboundToken}` }
    })
    expect(unbound.statusCode).toBe(403)

    const allowed = await http.inject({
      method: 'GET',
      url: '/api/internal/config/snapshot',
      headers: { authorization: `Bearer ${serviceToken}` }
    })
    expect(allowed.statusCode).toBe(200)
    const etag = allowed.headers.etag as string
    expect(etag).toMatch(/^".+"$/)
    const snapshot = unwrap<{ snapshotHash: string; serviceSettings: Record<string, unknown> }>(allowed)
    expect(snapshot.snapshotHash).toBeTruthy()
    expect(JSON.stringify(snapshot)).not.toContain('sk-admin-secret-999999')

    const notModified = await http.inject({
      method: 'GET',
      url: '/api/internal/config/snapshot',
      headers: { authorization: `Bearer ${serviceToken}`, 'if-none-match': etag }
    })
    expect(notModified.statusCode).toBe(304)

    const settingsUpdate = await http.inject({
      method: 'PUT',
      url: '/api/d/service-settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { timezone: 'UTC' }
    })
    expect(settingsUpdate.statusCode).toBe(200)
    const changed = await http.inject({
      method: 'GET',
      url: '/api/internal/config/snapshot',
      headers: { authorization: `Bearer ${serviceToken}` }
    })
    expect(changed.headers.etag).not.toBe(etag)
    const audit = app.ctx.get('audit') as AuditService
    const operations = await audit.listOperations({ actorId: adminId, action: 'nexmux.settings.update' })
    expect(operations.total).toBeGreaterThanOrEqual(1)
  })

  it('hardens CORS, CSRF, session tampering and path traversal', async () => {
    const preflight = await http.inject({
      method: 'OPTIONS',
      url: '/api/d/providers',
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'GET' }
    })
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined()
    const corsGet = await http.inject({
      method: 'GET',
      url: '/api/d/providers',
      headers: { origin: 'https://evil.example' }
    })
    expect(corsGet.headers['access-control-allow-origin']).toBeUndefined()

    expect(adminSessionCookie).not.toBe('')
    const wrongCsrf = await http.inject({
      method: 'POST',
      url: '/api/d/ops/provider-create',
      headers: {
        cookie: `nexmux_admin_session=${adminSessionCookie}`,
        'x-comlino-csrf': 'wrong-csrf-token'
      },
      payload: {
        displayName: 'CSRF Wrong',
        providerCode: 'csrf-wrong',
        baseUrl: 'https://csrf-wrong.example/v1',
        defaultProtocol: 'openai-chat'
      }
    })
    expect(wrongCsrf.statusCode).toBe(403)
    const missingCsrf = await http.inject({
      method: 'POST',
      url: '/api/d/ops/provider-create',
      headers: { cookie: `nexmux_admin_session=${adminSessionCookie}` },
      payload: { displayName: 'CSRF Missing', providerCode: 'csrf-missing', baseUrl: 'https://csrf-missing.example/v1' }
    })
    expect(missingCsrf.statusCode).toBe(403)

    const tamperedSession = await http.inject({
      method: 'GET',
      url: '/api/d/providers',
      headers: { cookie: 'nexmux_admin_session=tampered-invalid-session' }
    })
    expect([401, 403]).toContain(tamperedSession.statusCode)
    const invalidBearer = await http.inject({
      method: 'GET',
      url: '/api/d/providers',
      headers: { authorization: 'Bearer not-a-real-token' }
    })
    expect([401, 403]).toContain(invalidBearer.statusCode)

    const traversal = await http.inject({
      method: 'GET',
      url: '/api/d/call-logs/..%2F..%2Fetc%2Fpasswd',
      headers: { authorization: `Bearer ${adminToken}` }
    })
    expect(traversal.statusCode).toBeGreaterThanOrEqual(400)
    expect(traversal.body).not.toContain('root:')
  })

  it('requires the CSRF header for cookie-authenticated unsafe requests', async () => {
    expect(adminSessionCookie).not.toBe('')
    expect(adminCsrfToken).not.toBe('')
    const payload = {
      displayName: 'CSRF Provider',
      providerCode: 'csrf-provider',
      baseUrl: 'https://csrf.example.com/v1',
      defaultProtocol: 'openai-chat'
    }
    const blocked = await http.inject({
      method: 'POST',
      url: '/api/d/ops/provider-create',
      headers: { cookie: `nexmux_admin_session=${adminSessionCookie}` },
      payload
    })
    expect(blocked.statusCode).toBe(403)

    const allowed = await http.inject({
      method: 'POST',
      url: '/api/d/ops/provider-create',
      headers: {
        cookie: `nexmux_admin_session=${adminSessionCookie}`,
        'x-comlino-csrf': adminCsrfToken
      },
      payload
    })
    expect(allowed.statusCode).toBe(200)
    expect(unwrap<{ code: string }>(allowed).code).toBe('csrf-provider')
  })

  it('serves the runtime gateway, logs requests, updates live telemetry and debug channel', async () => {
    const adminHeaders = { authorization: `Bearer ${adminToken}` }
    runtimeMode = 'json'
    transportCalls.length = 0

    for (const [code, purpose, tiers] of [
      ['cost-book', 'COST', [{ upto: null, input: '2', output: '8', cacheRead: null, cacheWrite: null }]],
      ['sell-book', 'SELL', [{ upto: null, input: '4', output: '16', cacheRead: null, cacheWrite: null }]]
    ] as const) {
      const created = await http.inject({
        method: 'POST',
        url: '/api/d/price-books',
        headers: adminHeaders,
        payload: { code, purpose, currency: 'USD', tiers }
      })
      expect([200, 201]).toContain(created.statusCode)
      const activated = await http.inject({
        method: 'POST',
        url: `/api/d/price-books/${code}/versions/1/activate`,
        headers: adminHeaders,
        payload: {}
      })
      expect(activated.statusCode).toBe(200)
    }

    const provider = await http.inject({
      method: 'POST',
      url: '/api/d/ops/provider-create',
      headers: adminHeaders,
      payload: {
        displayName: 'Mock Upstream',
        providerCode: 'mock-up',
        baseUrl: 'https://mock-upstream.local/v1',
        defaultProtocol: 'openai-chat',
        apiKey: 'sk-console-upstream-secret',
        models: ['gpt-mock']
      }
    })
    expect([200, 201]).toContain(provider.statusCode)
    const providerDetail = unwrap<{ models: Array<{ providerModelId: string; upstreamModelId: string }> }>(
      await http.inject({ method: 'GET', url: '/api/d/providers/mock-up', headers: adminHeaders })
    )
    const modelId = providerDetail.models[0]!.providerModelId
    expect(modelId).toMatch(/^pmd_/)

    const modelSaved = await http.inject({
      method: 'POST',
      url: '/api/d/ops/model-save?code=mock-up~gpt-mock',
      headers: adminHeaders,
      payload: { costPriceBookCode: 'cost-book', costRate: 1 }
    })
    expect(modelSaved.statusCode).toBe(200)
    expect(unwrap<{ pricingSummary: string }>(modelSaved).pricingSummary).toContain('cost-book')

    const route = await http.inject({
      method: 'POST',
      url: '/api/d/routes',
      headers: adminHeaders,
      payload: {
        routeCode: 'general',
        displayName: 'General Chat',
        alias: 'general',
        candidates: [{ providerModelId: modelId, modelCode: 'mock-up~gpt-mock', weight: 100, priority: 'P0' }],
        config: { pricing: { sellPriceBookCode: 'sell-book' } }
      }
    })
    expect([200, 201]).toContain(route.statusCode)
    const published = await http.inject({
      method: 'POST',
      url: '/api/d/routes/general/publish',
      headers: adminHeaders,
      payload: { summary: 'console publish' }
    })
    expect(published.statusCode).toBe(200)

    const client = await http.inject({
      method: 'POST',
      url: '/api/d/clients',
      headers: adminHeaders,
      payload: {
        clientCode: 'gw-console',
        displayName: 'Console Gateway',
        routeIds: ['general'],
        externalProtocols: ['openai-chat', 'openai-responses']
      }
    })
    expect([200, 201]).toContain(client.statusCode)
    const clientBody = unwrap<{ appKeyPlaintext: string }>(client)
    const appKey = clientBody.appKeyPlaintext
    appKeyPlaintext = appKey
    expect(appKey.length).toBeGreaterThan(16)

    const completion = await http.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { authorization: `Bearer ${appKey}` },
      payload: { model: 'general', messages: [{ role: 'user', content: 'hello' }] }
    })
    expect(completion.statusCode).toBe(200)
    const completionBody = JSON.parse(completion.body) as {
      object: string
      choices: Array<{ message: { content: string } }>
      usage: { total_tokens: number }
    }
    expect(completionBody.object).toBe('chat.completion')
    expect(completionBody.choices[0]?.message.content).toBe('console mock reply')
    expect(completionBody.usage.total_tokens).toBe(150)
    expect(completion.body).not.toContain('sk-console-upstream-secret')
    expect(transportCalls.at(-1)?.headers?.authorization).toBe('Bearer sk-console-upstream-secret')
    const sentBody = JSON.parse(String(transportCalls.at(-1)?.body)) as { model: string }
    expect(sentBody.model).toBe('gpt-mock')

    const models = await http.inject({
      method: 'GET',
      url: '/v1/models',
      headers: { authorization: `Bearer ${appKey}` }
    })
    expect(models.statusCode).toBe(200)
    expect(JSON.parse(models.body)).toMatchObject({ object: 'list', data: [{ id: 'general' }] })

    const unauthorized = await http.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      payload: { model: 'general', messages: [{ role: 'user', content: 'hello' }] }
    })
    expect(unauthorized.statusCode).toBe(401)
    expect(JSON.parse(unauthorized.body)).toMatchObject({ error: { code: 'NMX_AUTH_INVALID' } })

    runtimeMode = 'sse'
    const stream = await http.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { authorization: `Bearer ${appKey}` },
      payload: { model: 'general', stream: true, messages: [{ role: 'user', content: 'hello' }] }
    })
    expect(stream.statusCode).toBe(200)
    expect(String(stream.headers['content-type'])).toContain('text/event-stream')
    expect(stream.body).toContain('"content":"stream-ok"')
    expect(stream.body).toContain('[DONE]')
    runtimeMode = 'json'

    // Request logs are persisted asynchronously; wait briefly for the DB write.
    let logTotal = 0
    for (let attempt = 0; attempt < 30 && logTotal < 2; attempt += 1) {
      const logs = await http.inject({ method: 'GET', url: '/api/d/call-logs', headers: adminHeaders })
      expect(logs.statusCode).toBe(200)
      logTotal = unwrap<{ total: number }>(logs).total
      if (logTotal < 2) await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(logTotal).toBeGreaterThanOrEqual(2)
    const logsResponse = await http.inject({ method: 'GET', url: '/api/d/call-logs', headers: adminHeaders })
    const logsBody = unwrap<{ items: Array<{ routeCode: string; costText: string; billingText: string; modelName: string }> }>(logsResponse)
    const firstLog = logsBody.items.find((item) => item.routeCode === 'general')
    expect(firstLog).toBeTruthy()
    expect(firstLog?.modelName).toContain('gpt-mock')
    expect(JSON.stringify(logsBody)).not.toContain('sk-console-upstream-secret')

    const live = await http.inject({ method: 'GET', url: '/api/d/route-monitor-live', headers: adminHeaders })
    expect(live.statusCode).toBe(200)
    expect(unwrap<{ source: string; fallback: boolean; summary: { requests60s: number } }>(live)).toMatchObject({
      source: 'MEMORY',
      fallback: false
    })
    expect(unwrap<{ summary: { requests60s: number } }>(live).summary.requests60s).toBeGreaterThanOrEqual(2)

    const debug = await http.inject({
      method: 'POST',
      url: '/api/d/debug/model-invoke',
      headers: adminHeaders,
      payload: { modelCode: 'mock-up~gpt-mock', text: 'ping' }
    })
    expect(debug.statusCode).toBe(200)
    expect(unwrap<{ reply: string; status: number }>(debug)).toMatchObject({ reply: 'console mock reply', status: 200 })

    const metricsResponse = await http.inject({ method: 'GET', url: '/api/d/route-monitor-live', headers: adminHeaders })
    expect(metricsResponse.statusCode).toBe(200)
  })

  it('loads official function plugins, templates, tools and prometheus metrics', async () => {
    const adminHeaders = { authorization: `Bearer ${adminToken}` }
    const templates = await http.inject({ method: 'GET', url: '/api/d/provider-templates?pageSize=200', headers: adminHeaders })
    expect(templates.statusCode).toBe(200)
    const templateBody = unwrap<{ items: Array<{ code: string; installed: boolean }>; total: number; counts: { all: number } }>(templates)
    expect(templateBody.total).toBe(101)
    expect(templateBody.items.map((item) => item.code)).toContain('openai')
    expect(templateBody.items.map((item) => item.code)).toContain('deepseek')
    const templateDetail = await http.inject({ method: 'GET', url: '/api/d/provider-templates/openai', headers: adminHeaders })
    expect(unwrap<{ code: string; baseUrl: string; source?: string }>(templateDetail)).toMatchObject({
      code: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      source: 'octafuse'
    })
    const deepseekTemplate = await http.inject({ method: 'GET', url: '/api/d/provider-templates/deepseek', headers: adminHeaders })
    const deepseek = unwrap<{
      code: string
      vendorKey?: string
      protocol: string
      endpoints?: Record<string, unknown>
      links?: Record<string, unknown>
      descriptionI18n?: Record<string, { name?: string }>
      models: string[]
    }>(deepseekTemplate)
    expect(deepseek).toMatchObject({
      code: 'deepseek',
      vendorKey: 'deepseek',
      protocol: 'openai-chat',
      links: { platform: 'https://platform.deepseek.com/' }
    })
    expect(deepseek.endpoints).toBeTruthy()
    expect(deepseek.descriptionI18n?.zh?.name).toBe('DeepSeek')
    expect(deepseek.models).toEqual(expect.arrayContaining(['deepseek-v4.1-flash', 'deepseek-v4-pro']))

    const plugins = await http.inject({ method: 'GET', url: '/api/d/plugins', headers: adminHeaders })
    expect(plugins.statusCode).toBe(200)
    const pluginBody = unwrap<{
      items: Array<{ id: string; status: string; providerTemplates: number; tools: number; promptSkills: number; adapters: number }>
      total: number
    }>(plugins)
    expect(pluginBody.total).toBe(6)
    expect(pluginBody.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'default-providers', status: 'LOADED', providerTemplates: 101, adapters: 1 }),
        expect.objectContaining({ id: 'tools', status: 'LOADED', tools: 3 }),
        expect.objectContaining({ id: 'web-search', status: 'LOADED', tools: 1 }),
        expect.objectContaining({ id: 'privacy-search', status: 'LOADED', tools: 1 }),
        expect.objectContaining({ id: 'mcp-connector', status: 'LOADED', tools: 0 }),
        expect.objectContaining({ id: 'prompt-skills', status: 'LOADED', promptSkills: 3 })
      ])
    )
    const azureTemplate = await http.inject({ method: 'GET', url: '/api/d/provider-templates/azure', headers: adminHeaders })
    expect(azureTemplate.statusCode).toBe(200)
    expect(unwrap<{ code: string; protocol: string; adapterId?: string }>(azureTemplate)).toMatchObject({
      code: 'azure',
      protocol: 'openai-chat',
      adapterId: 'azure-openai'
    })
    const providerDiagnostics = await http.inject({ method: 'GET', url: '/api/d/provider-diagnostics', headers: adminHeaders })
    expect(providerDiagnostics.statusCode).toBe(200)
    expect(unwrap<{ registryAvailable: boolean; checked: number; adapters: Array<{ id: string; active: boolean }> }>(providerDiagnostics)).toMatchObject({
      registryAvailable: true,
      adapters: expect.arrayContaining([expect.objectContaining({ id: 'azure-openai', active: true })])
    })
    const pluginLock = await http.inject({ method: 'GET', url: '/api/d/plugins/lock', headers: adminHeaders })
    expect(pluginLock.statusCode).toBe(200)
    expect(unwrap<{ registryAvailable: boolean; verified: boolean; drift: unknown[] }>(pluginLock)).toMatchObject({
      registryAvailable: true,
      verified: true,
      drift: []
    })
    // Local install sources outside the configured whitelist are rejected with a client error (no repo mutation).
    const deniedInstall = await http.inject({
      method: 'POST',
      url: '/api/d/plugins/install',
      headers: adminHeaders,
      payload: { source: { type: 'local', path: '/etc' } }
    })
    expect(deniedInstall.statusCode).toBeGreaterThanOrEqual(400)
    expect(deniedInstall.statusCode).toBeLessThan(500)

    const tools = await http.inject({ method: 'GET', url: '/api/d/tools', headers: adminHeaders })
    const toolBody = unwrap<{ items: Array<{ name: string; qualifiedName: string; kind: string }>; total: number }>(tools)
    expect(toolBody.total).toBe(8)
    expect(toolBody.items.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['current_time', 'json_format', 'text_stats', 'web_search', 'privacy_search', 'code-review', 'summarize', 'support-reply'])
    )
    expect(toolBody.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ qualifiedName: 'web-search:web_search', kind: 'tool' }),
        expect.objectContaining({ qualifiedName: 'privacy-search:privacy_search', kind: 'tool' }),
        expect.objectContaining({ qualifiedName: 'prompt-skills:code-review', kind: 'promptSkill' })
      ])
    )
    const renderedSkill = await http.inject({
      method: 'POST',
      url: '/api/d/prompt-skills/prompt-skills:code-review/render',
      headers: adminHeaders,
      payload: { variables: { language: 'typescript', code: 'const answer = 42' } }
    })
    expect(renderedSkill.statusCode).toBe(200)
    expect(unwrap<{ text: string }>(renderedSkill).text).toContain('const answer = 42')
    const invoked = await http.inject({
      method: 'POST',
      url: '/api/d/tools/current_time/invoke',
      headers: adminHeaders,
      payload: { timezone: 'UTC' }
    })
    expect(invoked.statusCode).toBe(200)
    expect(unwrap<{ ok: boolean; result: { iso: string; timezone: string } }>(invoked)).toMatchObject({
      ok: true,
      result: { timezone: 'UTC' }
    })
    const invalidTool = await http.inject({
      method: 'POST',
      url: '/api/d/tools/text_stats/invoke',
      headers: adminHeaders,
      payload: {}
    })
    expect(invalidTool.statusCode).toBeGreaterThanOrEqual(400)
    expect(invalidTool.statusCode).toBeLessThan(500)

    const setup = await http.inject({
      method: 'POST',
      url: '/api/d/plugins/default-providers/setup',
      headers: adminHeaders,
      payload: { config: { region: 'cn', apiKey: 'sk-plugin-shared-secret' } }
    })
    expect(setup.statusCode).toBe(200)
    const setupBody = unwrap<{ status: string; config: { region: string }; secretKeys: string[] }>(setup)
    expect(setupBody).toMatchObject({ status: 'CONFIGURED', config: { region: 'cn' }, secretKeys: ['apiKey'] })
    expect(JSON.stringify(setupBody)).not.toContain('sk-plugin-shared-secret')

    const cnTemplates = await http.inject({ method: 'GET', url: '/api/d/provider-templates?pageSize=200', headers: adminHeaders })
    expect(unwrap<{ total: number }>(cnTemplates).total).toBe(101)

    const authorize = await http.inject({
      method: 'POST',
      url: '/api/d/plugins/default-providers/authorize',
      headers: adminHeaders,
      payload: { method: 'apiKey', apiKey: 'sk-plugin-auth-secret' }
    })
    expect(authorize.statusCode).toBe(200)
    expect(unwrap<{ status: string; auth: { method: string; authorized: boolean } }>(authorize)).toMatchObject({
      status: 'AUTHORIZED',
      auth: { method: 'apiKey', authorized: true }
    })
    const diagnostics = await http.inject({
      method: 'GET',
      url: '/api/d/plugins/default-providers/diagnostics',
      headers: adminHeaders
    })
    expect(diagnostics.statusCode).toBe(200)
    const diagnosticsText = JSON.stringify(unwrap<Record<string, unknown>>(diagnostics))
    expect(diagnosticsText).not.toContain('sk-plugin-shared-secret')
    expect(diagnosticsText).not.toContain('sk-plugin-auth-secret')

    const metrics = await http.inject({ method: 'GET', url: '/metrics' })
    expect(metrics.statusCode).toBe(200)
    expect(String(metrics.headers['content-type'])).toContain('text/plain')
    expect(metrics.body).toContain('nexmux_gateway_requests_total')
    expect(metrics.body).toContain('nexmux_gateway_tokens_total')
  })

  it('stores detail logs under FULL policy, aggregates via jobs and evaluates alerts', async () => {
    const adminHeaders = { authorization: `Bearer ${adminToken}` }
    const settings = await http.inject({
      method: 'PUT',
      url: '/api/d/service-settings',
      headers: adminHeaders,
      payload: { logContentPolicy: 'FULL', detailLogRetentionDays: 7, logRetentionDays: 30 }
    })
    expect(settings.statusCode).toBe(200)

    const completion = await http.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { authorization: `Bearer ${appKeyPlaintext}` },
      payload: { model: 'general', messages: [{ role: 'user', content: 'detail-log-probe' }] }
    })
    expect(completion.statusCode).toBe(200)

    let detailRecord: { id: string; detailAvailable: boolean; promptMessages?: Array<{ content: string }>; responseContent?: string } | undefined
    for (let attempt = 0; attempt < 40 && detailRecord === undefined; attempt += 1) {
      const list = await http.inject({ method: 'GET', url: '/api/d/call-logs', headers: adminHeaders })
      const items = unwrap<{ items: Array<{ id: string }> }>(list).items
      const latest = items[0]
      if (latest !== undefined) {
        const detail = await http.inject({ method: 'GET', url: `/api/d/call-logs/${latest.id}`, headers: adminHeaders })
        const body = unwrap<{ id: string; detailAvailable: boolean; promptMessages?: Array<{ content: string }>; responseContent?: string }>(detail)
        if (body.detailAvailable && body.promptMessages !== undefined && body.promptMessages.length > 0) {
          detailRecord = body
        }
      }
      if (detailRecord === undefined) await new Promise((resolve) => setTimeout(resolve, 25))
    }
    expect(detailRecord).toBeTruthy()
    expect(detailRecord?.promptMessages?.[0]?.content).toBe('detail-log-probe')
    expect(detailRecord?.responseContent).toContain('console mock reply')

    const cleanup = await runNexmuxDetailCleanup(app, {
      now: new Date(Date.now() + 9 * 86_400_000),
      detailLogDir
    })
    expect(cleanup.detailsRemoved).toBeGreaterThanOrEqual(1)
    expect(cleanup.requestLogsRemoved).toBe(0)
    const afterCleanup = await http.inject({ method: 'GET', url: `/api/d/call-logs/${detailRecord!.id}`, headers: adminHeaders })
    expect(unwrap<{ detailAvailable: boolean }>(afterCleanup).detailAvailable).toBe(false)

    const rollups = await runNexmuxRollup(app, new Date(Date.now() + 60_000))
    expect(rollups.length).toBeGreaterThanOrEqual(1)
    const aggregates = await new MetricAggregateService(app.ctx.get('database') as never).list({ bucket: 'MINUTE', dimensionType: 'TOTAL' })
    expect(aggregates.length).toBeGreaterThanOrEqual(1)
    expect(Number((aggregates.at(-1)!.metrics as { requests?: number }).requests ?? 0)).toBeGreaterThanOrEqual(1)

    // Minute/hour/day rollup plus the compensation task for missed windows.
    const boundaryRollups = await runNexmuxRollup(app, new Date('2027-01-02T00:00:00.000Z'))
    expect(boundaryRollups.map((item) => item.bucket)).toEqual(['MINUTE', 'HOUR', 'DAY'])
    const reconcileAt = new Date('2027-01-02T00:15:00.000Z')
    const reconcile = await runNexmuxRollupReconcile(app, { at: reconcileAt, lookbackHours: 3, lookbackDays: 2 })
    expect(reconcile.hours.length + reconcile.days.length).toBeGreaterThan(0)
    const reconcileAgain = await runNexmuxRollupReconcile(app, { at: reconcileAt, lookbackHours: 3, lookbackDays: 2 })
    expect(reconcileAgain.hours).toHaveLength(0)
    expect(reconcileAgain.days).toHaveLength(0)

    const rule = await http.inject({
      method: 'POST',
      url: '/api/d/alert-rules',
      headers: adminHeaders,
      payload: {
        name: 'Gateway requests observed',
        metric: 'REQUESTS',
        operator: 'gte',
        threshold: 1,
        windowSeconds: 3600,
        severity: 'INFO'
      }
    })
    expect(rule.statusCode).toBe(200)
    const evaluation = await runNexmuxAlertEvaluation(app)
    expect(evaluation.evaluated).toBeGreaterThanOrEqual(1)
    expect(evaluation.firing.length).toBeGreaterThanOrEqual(1)
    const events = await http.inject({ method: 'GET', url: '/api/d/alert-events', headers: adminHeaders })
    expect(unwrap<{ total: number }>(events).total).toBeGreaterThanOrEqual(1)

    const costReconciliation = await runNexmuxCostReconciliation(app)
    expect(costReconciliation.checked).toBeGreaterThanOrEqual(1)
    const quotaReconcile = await runNexmuxQuotaCounterReconcile(app)
    expect(quotaReconcile.checked).toBeGreaterThanOrEqual(0)
    const usageAudit = await runNexmuxStreamUsageAudit(app)
    expect(usageAudit.totalStreamRequests).toBeGreaterThanOrEqual(0)
    const jobMetrics = await http.inject({ method: 'GET', url: '/metrics' })
    expect(jobMetrics.statusCode).toBe(200)
    expect(jobMetrics.body).toContain('nexmux_job_runs_total')
    expect(jobMetrics.body).toContain('nexmux_cost_reconciliation_mismatches')
    expect(jobMetrics.body).toContain('nexmux_quota_counter_reconcile_repaired')
    expect(jobMetrics.body).toContain('nexmux_stream_usage_missing')
  })

  it('enforces multi-instance rate limits through nm_limit_counter', async () => {
    const adminHeaders = { authorization: `Bearer ${adminToken}` }
    const updated = await http.inject({
      method: 'PUT',
      url: '/api/d/clients/gw-console',
      headers: adminHeaders,
      payload: {
        rateLimitSpec: JSON.stringify([
          { name: 'one-rpm', limitType: 'RPM', limit: 1, scopeAll: true, status: 'enabled' }
        ])
      }
    })
    expect(updated.statusCode).toBe(200)
    const first = await http.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { authorization: `Bearer ${appKeyPlaintext}` },
      payload: { model: 'general', messages: [{ role: 'user', content: 'limit-1' }] }
    })
    expect(first.statusCode).toBe(200)
    const second = await http.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { authorization: `Bearer ${appKeyPlaintext}` },
      payload: { model: 'general', messages: [{ role: 'user', content: 'limit-2' }] }
    })
    expect(second.statusCode).toBe(429)
    expect(JSON.parse(second.body)).toMatchObject({ error: { code: 'NMX_RATE_LIMITED' } })
    expect(second.headers['retry-after']).toBeTruthy()
    const rows = (await (app.ctx.get('database') as { raw: { em: { getConnection(): { execute(sql: string): Promise<unknown[]> } } } }).raw.em
      .getConnection()
      .execute('select counter_key, used from nm_limit_counter')) as Array<Record<string, unknown>>
    expect(rows.length).toBeGreaterThanOrEqual(1)
    expect(rows.some((row) => String(row.counter_key).includes('rl_1'))).toBe(true)
  })

  it('serves the framework login page and enforces bootstrap YAML roles/permissions', async () => {
    // Public login page comes from @comlino/ui-admin and is fetched by page id.
    const loginPage = await http.inject({ method: 'GET', url: '/api/pages/comlino.admin.login' })
    expect(loginPage.statusCode).toBe(200)
    const loginBody = unwrap<{ schema: { page: { id: string }; body: { type: string } } }>(loginPage)
    expect(loginBody.schema.page.id).toBe('comlino.admin.login')
    expect(loginBody.schema.body.type).toBe('Login')

    const changePage = await http.inject({ method: 'GET', url: '/api/pages/comlino.admin.change-password' })
    expect(changePage.statusCode).toBe(200)

    const sitemapResponse = await http.inject({ method: 'GET', url: '/api/sitemap' })
    expect(sitemapResponse.statusCode).toBe(200)
    const sitemap = JSON.parse(sitemapResponse.body) as {
      auth: { loginPath: string }
      menus: Array<{ id: string; children?: Array<{ id: string; pageId?: string; path?: string }> }>
    }
    expect(sitemap.auth.loginPath).toBe('/login')
    expect(sitemap.menus.map((menu) => menu.id)).toContain('login')

    const iam = app.ctx.get('iam') as IamService
    const roles = await iam.listRoles()
    const byCode = new Map(roles.map((role) => [role.code, role]))
    expect([...byCode.keys()]).toEqual(expect.arrayContaining(['sys_admin', 'operator', 'viewer', 'nexmux_internal_service']))
    const grantsOf = async (code: string) => (await iam.listGrants(byCode.get(code)!.id)).map((grant) => grant.resourceKey)
    const sysAdminGrants = await grantsOf('sys_admin')
    expect(sysAdminGrants).toContain('nexmux.console.provider:manage')
    expect(sysAdminGrants).not.toContain('nexmux.console.internal:read')
    const operatorGrants = await grantsOf('operator')
    expect(operatorGrants).toEqual(
      expect.arrayContaining(['nexmux.console.provider:manage', 'nexmux.console.route:publish', 'nexmux.console.ops:export'])
    )
    expect(operatorGrants).not.toContain('admin.iam.role:create')
    const viewerGrants = await grantsOf('viewer')
    expect(viewerGrants).toContain('nexmux.console.provider:view')
    expect(viewerGrants).not.toContain('nexmux.console.provider:manage')
    expect(viewerGrants).not.toContain('nexmux.console.ops:export')
    expect(viewerGrants).not.toContain('nexmux.console.internal:read')
    const serviceGrants = await grantsOf('nexmux_internal_service')
    expect(serviceGrants).toContain('nexmux.console.internal:read')

    // Bind a viewer user from the YAML role definition and verify generic permissions.
    const identity = app.ctx.get('identity') as IdentityService
    const viewerPassword = 'ViewerPass123!'
    const viewerRoleId = byCode.get('viewer')!.id
    const viewerUser = await identity.register(
      { username: 'yaml-viewer', password: viewerPassword, displayName: 'YAML Viewer' },
      { passwordChangeRequired: false }
    )
    await iam.createBinding({ roleId: viewerRoleId, subjectType: 'user', subjectId: viewerUser.id, scope: { type: 'system' } })
    const viewerLogin = await login('yaml-viewer', viewerPassword)
    const viewerHeaders = { authorization: `Bearer ${viewerLogin.token}` }
    const viewerProviders = await http.inject({ method: 'GET', url: '/api/d/providers', headers: viewerHeaders })
    expect(viewerProviders.statusCode).toBe(200)
    const viewerCreate = await http.inject({
      method: 'POST',
      url: '/api/d/ops/provider-create',
      headers: viewerHeaders,
      payload: { displayName: 'Denied', providerCode: 'denied', baseUrl: 'https://example.com/v1' }
    })
    expect(viewerCreate.statusCode).toBe(403)
    // Plugin view/lock diagnostics are readable; plugin lifecycle mutations require plugin:manage.
    expect((await http.inject({ method: 'GET', url: '/api/d/plugins', headers: viewerHeaders })).statusCode).toBe(200)
    expect((await http.inject({ method: 'GET', url: '/api/d/plugins/lock', headers: viewerHeaders })).statusCode).toBe(200)
    for (const request of [
      { method: 'POST', url: '/api/d/plugins/install', payload: { source: { type: 'local', path: '/tmp/denied' } } },
      { method: 'POST', url: '/api/d/plugins/demo-plugin/upgrade', payload: { source: { type: 'local', path: '/tmp/denied' } } },
      { method: 'POST', url: '/api/d/plugins/demo-plugin/uninstall', payload: {} },
      { method: 'POST', url: '/api/d/plugins/reload', payload: {} },
      { method: 'POST', url: '/api/d/plugins/demo-plugin/oauth/start', payload: { method: 'oauth2' } },
      { method: 'POST', url: '/api/d/plugins/demo-plugin/oauth/callback', payload: { code: 'c', state: 's' } },
      { method: 'POST', url: '/api/d/plugins/demo-plugin/oauth/poll', payload: {} },
      { method: 'POST', url: '/api/d/plugins/demo-plugin/refresh', payload: {} },
      { method: 'POST', url: '/api/d/plugins/demo-plugin/revoke', payload: {} },
      { method: 'POST', url: '/api/d/plugins/demo-plugin/api-key/rotate', payload: { apiKey: 'sk-denied' } }
    ]) {
      const denied = await http.inject({ ...request, headers: viewerHeaders })
      expect(denied.statusCode, `${request.method} ${request.url}`).toBe(403)
    }
    expect((await http.inject({ method: 'GET', url: '/api/d/call-logs-export', headers: viewerHeaders })).statusCode).toBe(403)

    const operatorRoleId = byCode.get('operator')!.id
    const operatorUser = await identity.register(
      { username: 'yaml-operator', password: 'OperatorPass123!', displayName: 'YAML Operator' },
      { passwordChangeRequired: false }
    )
    await iam.createBinding({ roleId: operatorRoleId, subjectType: 'user', subjectId: operatorUser.id, scope: { type: 'system' } })
    const operatorLogin = await login('yaml-operator', 'OperatorPass123!')
    const operatorHeaders = { authorization: `Bearer ${operatorLogin.token}` }
    const operatorCreate = await http.inject({
      method: 'POST',
      url: '/api/d/ops/provider-create',
      headers: operatorHeaders,
      payload: {
        displayName: 'Operator Provider',
        providerCode: 'operator-provider',
        baseUrl: 'https://operator.example.com/v1',
        defaultProtocol: 'openai-chat'
      }
    })
    expect(operatorCreate.statusCode).toBe(200)
    const operatorExport = await http.inject({
      method: 'GET',
      url: '/api/d/call-logs-export',
      headers: operatorHeaders
    })
    expect(operatorExport.statusCode).toBe(200)
    expect(unwrap<{ mimeType: string; content: string; redacted: boolean }>(operatorExport)).toMatchObject({
      mimeType: 'text/csv; charset=utf-8',
      redacted: true
    })
    const operatorRolesCreate = await http.inject({
      method: 'POST',
      url: '/api/iam/roles',
      headers: operatorHeaders,
      payload: { code: 'forbidden-role', name: 'Forbidden Role' }
    })
    expect(operatorRolesCreate.statusCode).toBe(403)
  })
})
