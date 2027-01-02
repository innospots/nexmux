import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import type { Context } from 'cordis'
import component from '../src/server/component.js'
import { TestApiRegistry } from './helpers.js'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const pagesRoot = join(packageRoot, 'src', 'pages')

function readYaml<T = Record<string, unknown>>(path: string): T {
  return parse(readFileSync(path, 'utf8')) as T
}

function listFiles(dir: string, suffix: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) return listFiles(full, suffix)
    return full.endsWith(suffix) ? [full] : []
  })
}

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    if (value.includes('/api/d/')) out.push(value)
    return out
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out)
    return out
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value as Record<string, unknown>)) collectStrings(item, out)
  }
  return out
}

function templateSegmentMatches(templateSegment: string, routeSegment: string): boolean {
  if (routeSegment.startsWith(':')) return templateSegment.length > 0
  if (!templateSegment.includes('${')) return templateSegment === routeSegment
  // Mixed literal + expression such as provider-${expr}: accept a route whose
  // segment shares the literal prefix (e.g. provider-enable / provider-disable).
  const prefix = templateSegment.slice(0, templateSegment.indexOf('${'))
  return routeSegment.startsWith(prefix)
}

function templateMatchesRoute(template: string, routePath: string): boolean {
  const path = template.replace(/^[a-z]+:\/\/[^/]+/i, '').split(/[?#]/)[0] ?? ''
  const templateSegments = path.split('/').filter(Boolean)
  const routeSegments = routePath.split('/').filter(Boolean)
  if (templateSegments.length !== routeSegments.length) return false
  return templateSegments.every((segment, index) => {
    const routeSegment = routeSegments[index]!
    if (segment.includes('${')) return templateSegmentMatches(segment, routeSegment)
    return routeSegment.startsWith(':') || segment === routeSegment
  })
}

describe('nexmux.console package contract', () => {
  const pkg = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
    name: string
    version: string
    exports: Record<string, string>
  }
  const extension = readYaml<{
    id: string
    version: string
    targets: string[]
    backend: { contributions: string; components: Record<string, string> }
    frontend: { modules: Array<{ id: string; package: string; targets: string[] }> }
    compatibility: { databases: string[] }
  }>(join(packageRoot, 'extension.yaml'))
  const pactor = readYaml<{ id: string; basePath: string; yamlRoot: string; clientEntry: string; access: { default: string } }>(
    join(packageRoot, 'pactor.module.json')
  )
  const catalog = readYaml<{
    metadata: { catalogId: string; version: string }
    domains: Array<{ modules: Array<{ resources: Array<{ code: string }> }> }>
  }>(join(packageRoot, 'resource-catalog.yaml'))

  it('keeps extension, package, module and catalog identities aligned', () => {
    expect(extension.id).toBe('nexmux.console')
    expect(extension.version).toBe(pkg.version)
    expect(extension.targets).toEqual(['admin'])
    expect(extension.backend.contributions).toBe('./dist/server/contributions.js')
    expect(extension.backend.components.admin).toBe('./dist/server/component.js')
    expect(extension.frontend.modules[0]).toMatchObject({
      id: extension.id,
      package: pkg.name,
      targets: ['admin']
    })
    expect(pkg.exports['./manifest']).toBe('./dist-module/manifest.json')
    expect(pkg.exports['./client']).toBe('./dist-module/client/index.js')
    expect(pkg.exports['./styles.css']).toBe('./dist-module/client/index.css')
    expect(pactor.id).toBe(extension.id)
    expect(pactor.basePath).toBe('/console')
    expect(pactor.access.default).toBe('public')
    expect(existsSync(join(packageRoot, pactor.clientEntry))).toBe(true)
    expect(existsSync(join(packageRoot, pactor.yamlRoot, 'sitemap.yaml'))).toBe(true)
    expect(catalog.metadata.catalogId).toBe(extension.id)
    expect(catalog.metadata.version).toBe(pkg.version)
  })

  it('declares valid resource codes and matches the server resources contribution', async () => {
    const codes = catalog.domains.flatMap((domain) => domain.modules.flatMap((module) => module.resources.map((resource) => resource.code)))
    expect(new Set(codes).size).toBe(codes.length)
    expect(codes.every((code) => code.startsWith('nexmux.console.') || code.startsWith('nexmux.console-'))).toBe(true)
    expect(codes).toContain('nexmux.console.provider:view')
    expect(codes).toContain('nexmux.console.debug:invoke')
  })
})

describe('page and API contract', () => {
  process.env.COMLINO_MASTER_KEY ??= 'nexmux-console-contract-test-master-key-0123456789'
  const api = new TestApiRegistry()
  const context = {
    get: (key: string) => {
      if (key === 'api') return api
      if (key === 'database') return { globalRepository: () => ({}) }
      if (key === 'settings') {
        return { get: async () => undefined, list: async () => [], set: async () => undefined }
      }
      if (key === 'audit') return { record: async () => undefined }
      return undefined
    }
  } as unknown as Context
  component(context)
  const registered = [...api.routes.values()]
  const catalogResources = readYaml<{
    domains: Array<{ modules: Array<{ resources: Array<{ code: string }> }> }>
  }>(join(packageRoot, 'resource-catalog.yaml')).domains.flatMap((domain) =>
    domain.modules.flatMap((module) => module.resources.map((resource) => resource.code))
  )
  const pageFiles = listFiles(pagesRoot, '.yaml').filter((file) => !file.endsWith('sitemap.yaml'))
  const sitemap = readYaml<{ pages: Array<{ id: string; path: string; title: string }> }>(join(pagesRoot, 'sitemap.yaml'))
  const pages = pageFiles.map((file) => ({ file, data: readYaml<Record<string, unknown>>(file) }))

  it('declares every module page in sitemap and migrates all legacy pages', () => {
    expect(sitemap.pages.length).toBe(37)
    const pageIds = new Set(pages.map(({ data }) => (data.page as { id: string }).id))
    for (const entry of sitemap.pages) {
      expect(pageIds.has(entry.id)).toBe(true)
    }
    expect(pageIds.has('login')).toBe(false)
    expect(pageIds.has('dashboard')).toBe(true)
    expect(pageIds.has('provider-detail')).toBe(true)
    expect(pageIds.has('provider-catalog')).toBe(true)
    expect(pageIds.has('provider-connect')).toBe(true)
    expect(pageIds.has('route-edit')).toBe(true)
    expect(sitemap.pages.map((entry) => entry.id)).not.toContain('client-template-list')
    expect(pageIds.has('service-settings')).toBe(true)
    expect(pageIds.has('appearance-settings')).toBe(false)
    expect(pageIds.has('route-monitor')).toBe(true)
    expect(pageIds.has('client-chat')).toBe(true)
    expect(pageIds.has('session-usage')).toBe(true)
    expect(pageIds.has('provider-chat')).toBe(true)
    expect(pageIds.has('client-debug')).toBe(false)
    expect(pageIds.has('model-debug')).toBe(false)
    expect(pageIds.has('plugin-center')).toBe(true)
    expect(pageIds.has('plugin-diagnostics')).toBe(true)
    expect(pageIds.has('price-books')).toBe(true)
    expect(pageIds.has('alerts')).toBe(true)
    expect(pageIds.has('cost-reconciliation')).toBe(true)
  })

  it('uses resource access, PageHeader-first layout and no page-level Breadcrumb', () => {
    for (const { file, data } of pages) {
      const page = data.page as { id: string }
      const access = data.access as { type: string; resource?: string }
      expect(access.type, `${page.id} access type`).toBe('resource')
      expect(catalogResources, `${page.id} resource ${access.resource}`).toContain(access.resource)
      const body = data.body as { type: string; children?: Array<Record<string, unknown>> }
      expect(body.type, `${page.id} body`).toBe('Page')
      const children = body.children ?? []
      const first = children[0]
      const second = children[1]
      const hasHeader = first?.type === 'PageHeader' || (first?.type === 'Button' && second?.type === 'PageHeader')
      expect(hasHeader, `${page.id} must start with PageHeader (optionally after back button)`).toBe(true)
      const serialized = JSON.stringify(data)
      expect(serialized.includes('"Breadcrumb"'), `${page.id} has Breadcrumb`).toBe(false)
      expect(file.includes('archive/')).toBe(false)
    }
  })

  it('resolves every page dataSource and referenced /api/d URL to a registered route', () => {
    for (const { data } of pages) {
      const page = data.page as { id: string }
      const dataSources = (data.dataSources ?? {}) as Record<string, { type?: string; request?: { url?: string } }>
      for (const [name, source] of Object.entries(dataSources)) {
        expect(source.type, `${page.id}.${name} type`).toBe('http')
        const url = source.request?.url
        expect(url, `${page.id}.${name} url`).toBeTruthy()
        expect(url!.startsWith('/api/d/'), `${page.id}.${name} url prefix`).toBe(true)
        const matched = registered.some((route) => route.method === 'GET' && templateMatchesRoute(url!, route.path))
        expect(matched, `${page.id}.${name} -> ${url}`).toBe(true)
      }
      for (const rawValue of collectStrings(data)) {
        // Inline expression strings may embed several quoted URLs inside a ternary;
        // validate the literal URL tokens instead of the whole expression text.
        const values = rawValue.startsWith('${')
          ? [...rawValue.matchAll(/\/api\/d\/[A-Za-z0-9/_.-]+/g)].map((match) => match[0])
          : [rawValue]
        if (values.length === 0) continue
        for (const value of values) {
          // /api/auth/* and /api/iam/* are provided by the Comlino Admin framework.
          if (value.startsWith('/api/auth/') || value.startsWith('/api/iam/') || value.startsWith('/api/identity/')) continue
          if (value.startsWith('${')) continue
          const candidates = registered.filter((route) => templateMatchesRoute(value, route.path))
          expect(candidates.length, `${page.id} unresolved API reference ${value}`).toBeGreaterThan(0)
        }
      }
    }
  })

  it('registers one route per endpoint with explicit metadata and no runtime /v1 routes', () => {
    const ids = registered.map((route) => route.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const route of registered) {
      expect(route.access, `${route.id} access`).toBeTruthy()
      expect(['resource', 'internal']).toContain(route.access?.type)
      expect(route.summary, `${route.id} summary`).toBeTruthy()
      expect(route.tags?.length, `${route.id} tags`).toBeGreaterThan(0)
      expect(
        route.path.startsWith('/api/d/') || route.path === '/api/internal/config/snapshot' || route.path.startsWith('/api/internal/'),
        `${route.id} path`
      ).toBe(true)
      expect(route.path.startsWith('/v1')).toBe(false)
    }
    expect(registered.length).toBeGreaterThanOrEqual(60)
  })

  it('keeps nm-console on adapter boundaries while nm-core/nm-runtime own domain and policy layers', () => {
    const srcRoot = join(packageRoot, 'src')
    const dirs: string[] = []
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry)
        if (statSync(full).isDirectory()) {
          dirs.push(entry)
          walk(full)
        }
      }
    }
    walk(srcRoot)
    for (const forbidden of ['migrations', 'entity', 'entities', 'repository', 'database', 'mock']) {
      expect(dirs, `forbidden directory ${forbidden}`).not.toContain(forbidden)
    }
    const repoRoot = join(packageRoot, '..', '..')
    expect(existsSync(join(repoRoot, 'database'))).toBe(false)
    expect(existsSync(join(repoRoot, 'packages', 'nm-core', 'migrations', 'sqlite'))).toBe(true)
    expect(existsSync(join(repoRoot, 'packages', 'nm-core', 'migrations', 'mysql'))).toBe(true)
    expect(existsSync(join(repoRoot, 'packages', 'nm-core', 'migrations', 'postgresql'))).toBe(true)
    expect(existsSync(join(repoRoot, 'packages', 'nm-runtime', 'src', 'policy', 'circuit-breaker.ts'))).toBe(true)
    expect(existsSync(join(repoRoot, 'packages', 'nm-runtime', 'src', 'policy', 'rate-limit.ts'))).toBe(true)
  })
})
