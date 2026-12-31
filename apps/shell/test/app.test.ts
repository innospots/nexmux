import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ComlinoApplication } from '@comlino/core/runtime'
import { createNexmuxShellApp } from '../src/server/app.js'

interface InjectResponse {
  statusCode: number
  body: string
  json: () => unknown
}

interface HttpInject {
  inject: (input: { method: string; url: string }) => Promise<InjectResponse>
}

let app: ComlinoApplication
let http: HttpInject

beforeAll(async () => {
  app = await createNexmuxShellApp({ listen: false })
  await app.start()
  http = app.ctx.get('http') as unknown as HttpInject
})

afterAll(async () => {
  await app.stop()
})

describe('Nexmux shell', () => {
  it('starts with the local SQLite baseline and no IAM/security components', async () => {
    const diagnostics = await app.diagnostics()
    expect(diagnostics.applicationId).toBe('nexmux-console')
    expect(diagnostics.realm).toBe('admin')
    expect(diagnostics.phase).toBe('ready')
    const ids = diagnostics.components.map((component) => component.id)
    expect(ids).toContain('shell.sqlite')
    expect(ids).toContain('extension:nexmux.console')
    expect(ids).not.toContain('core.security')
    expect(diagnostics.contributions.modules).toBeGreaterThanOrEqual(1)
  })

  it('serves the aggregated sitemap with module pages and menus', async () => {
    const response = await http.inject({ method: 'GET', url: '/api/sitemap' })
    expect(response.statusCode).toBe(200)
    const sitemap = JSON.parse(response.body) as {
      layout: string
      pages: Array<{ id: string; path: string }>
      menus: Array<{ id: string; pageId?: string; path?: string; children?: unknown[] }>
      auth: { loginPath: string }
    }
    expect(sitemap.layout).toBe('admin')
    expect(sitemap.auth.loginPath).toBe('/console/login')
    expect(sitemap.pages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'nexmux.console:dashboard', path: '/console' }),
        expect.objectContaining({ id: 'nexmux.console:provider-list', path: '/console/providers' }),
        expect.objectContaining({ id: 'nexmux.console:route-list', path: '/console/routes' }),
        expect.objectContaining({ id: 'nexmux.console:route-monitor', path: '/console/route-monitor' }),
        expect.objectContaining({ id: 'nexmux.console:provider-detail', path: '/console/providers/:code' }),
        expect.objectContaining({ id: 'nexmux.console:client-list', path: '/console/gateways' })
      ])
    )
    expect(sitemap.pages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'system-users', path: '/console/users' }),
        expect.objectContaining({ id: 'system-roles', path: '/console/roles' }),
        expect.objectContaining({ id: 'system-login-logs', path: '/console/login-logs' }),
        expect.objectContaining({ id: 'system-access-logs', path: '/console/audit' }),
        expect.objectContaining({ id: 'appearance-settings', path: '/console/appearance-settings' }),
        expect.objectContaining({ id: 'profile', path: '/console/profile' }),
        expect.objectContaining({ id: 'role-detail', path: '/console/roles/detail' })
      ])
    )
    expect(sitemap.menus.map((menu) => menu.id)).toEqual(expect.arrayContaining(['home', 'routing', 'observability', 'system', 'settings']))
    const systemMenu = (sitemap.menus as Array<{ id: string; title?: string; children?: Array<{ id: string; pageId?: string; title?: string }> }>).find((menu) => menu.id === 'system')
    expect(systemMenu?.title).toBe('系统')
    expect(systemMenu?.children?.map((item) => item.title)).toEqual(['用户', '角色', '登录日志', '访问日志', '外观'])
    expect(systemMenu?.children?.map((item) => item.pageId)).toEqual(['system-users', 'system-roles', 'system-login-logs', 'system-access-logs', 'appearance-settings'])
    expect(sitemap.menus.map((menu) => menu.id)).not.toContain('debug')
  })

  it('serves page DSL and mock APIs from the same process', async () => {
    const page = await http.inject({ method: 'GET', url: '/api/pages/nexmux.console:dashboard' })
    expect(page.statusCode).toBe(200)
    const pageBody = JSON.parse(page.body) as { schema: { page: { id: string }; body: { type: string; children: Array<{ type: string }> } } }
    expect(pageBody.schema.page.id).toBe('dashboard')
    expect(pageBody.schema.body.children[0]?.type).toBe('PageHeader')

    const providers = await http.inject({ method: 'GET', url: '/api/d/providers' })
    expect(providers.statusCode).toBe(200)
    const envelope = JSON.parse(providers.body) as { success: boolean; data: { items: Array<{ code: string }>; filters: { status: unknown[] } } }
    expect(envelope.success).toBe(true)
    expect(envelope.data.items.map((item) => item.code)).toContain('openai')
    expect(envelope.data.filters.status.length).toBeGreaterThan(0)
  })

  it('returns consistent mock error envelopes', async () => {
    const response = await http.inject({ method: 'GET', url: '/api/d/providers/missing-provider' })
    expect(response.statusCode).toBe(404)
    const body = JSON.parse(response.body) as { success: boolean; code: string }
    expect(body.success).toBe(false)
    expect(body.code).toBe('RESOURCE.NOT_FOUND')
  })
})
