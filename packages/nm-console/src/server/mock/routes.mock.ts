import type { ModelOptionsVo, RouteCreateRequest, RouteListResult, RouteModelRowVo, RouteRecord, RouteVersionVo } from '../route/domain/vo/route.vo.js'
import type { SelectOption } from '../shared/domain/vo/common.vo.js'
import { asRecord, paginate, requireString, splitList, str } from '../shared/query.js'
import { mockBusiness, mockConflict, mockNotFound } from './mock-helpers.js'
import { buildCandidateRows, routeTypeOf, toRouteListResult, toRouteRecord } from '../route/mapper/route.mapper.js'
import type { MockStore } from './store.js'

function parseFlag(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value
  if (value === 'on' || value === 'true' || value === '1') return true
  if (value === 'off' || value === 'false' || value === '0') return false
  return fallback
}

function nextVersion(store: MockStore, code: string, record: RouteRecord, summary: string, status: RouteVersionVo['status']): RouteVersionVo {
  const list = store.state.routeVersions[code] ?? []
  const version = `v${list.length + 1}`
  const entry: RouteVersionVo = {
    version,
    createdAt: store.now(),
    operator: 'admin',
    summary,
    status,
    snapshot: {
      alias: record.alias,
      path: record.path,
      protocol: record.protocol,
      strategy: record.strategy,
      models: record.models,
      stickySession: record.stickySession,
      healthFilter: record.healthFilter
    }
  }
  store.state.routeVersions[code] = [...list, entry]
  return entry
}

export function listRoutes(store: MockStore, query: Record<string, unknown>): RouteListResult & { page: number; pageSize: number } {
  const result = toRouteListResult(store, query)
  const page = paginate(result.items, query, 20)
  return { ...result, items: page.items, page: page.page, pageSize: page.pageSize }
}

export function getRoute(store: MockStore, code: string): RouteRecord {
  const record = store.state.routes.find((item) => item.code === code || item.id === code)
  if (!record) mockNotFound(`Route ${code}`)
  return toRouteRecord(record)
}

export function listModelOptions(store: MockStore): ModelOptionsVo {
  const items: SelectOption[] = store.state.models.map((model) => ({
    value: model.code,
    label: `${model.name}（${model.code}）`
  }))
  return { items }
}

export function createRoute(store: MockStore, rawBody: unknown): RouteRecord {
  store.assertOpen()
  const body = asRecord(rawBody) as RouteCreateRequest & { name?: string; strategy?: string; healthFilter?: unknown; stickySession?: unknown }
  const routeCode = str(body.routeCode) || requireString(asRecord(rawBody), 'code')
  const name = str(body.displayName) || requireString(asRecord(rawBody), 'name')
  if (store.state.routes.some((item) => item.code === routeCode)) mockConflict('routeCode')
  const alias = str(body.alias)
  if (alias !== '' && store.state.routes.some((item) => item.alias === alias && item.alias !== '')) mockConflict('alias')
  const models = buildCandidateRows(store, body.candidates)
  const type = routeTypeOf(models)
  const now = store.now()
  const strategy = str(body.strategyType) || str(body.strategy) || 'FIXED'
  const tags = Array.isArray(body.tags) ? body.tags.map(String) : splitList(body.tags ?? '')
  const record: RouteRecord = {
    id: store.nextId('rt'),
    code: routeCode,
    name,
    type: type.type,
    typeLabel: type.typeLabel,
    alias,
    tags,
    tagsText: tags.join(' · '),
    description: str(body.description),
    status: 'draft',
    statusLabel: '草稿',
    path: str(body.path) || '/v1/chat/completions',
    protocol: str(body.protocol) || 'OpenAI / Chat Completions',
    operation: str(asRecord(rawBody).operation) || 'chat.completions',
    strategy,
    strategyLabel: strategy,
    strategySummary: strategy,
    stickySession: parseFlag(body.stickySession, false),
    healthFilter: parseFlag(body.healthFilter, true),
    models,
    entrySummary: '',
    policySummary: '',
    enabledModelCount: 0,
    weightTotal: 0,
    createdAt: now,
    updatedAt: now,
    shortDate: now.slice(5, 10),
    operator: 'admin',
    publishedBy: '',
    publishedRouteSpec: null,
    hasUnpublishedChanges: true
  }
  const view = toRouteRecord(record)
  store.state.routes.push(view)
  nextVersion(store, routeCode, view, '创建草稿', 'draft')
  return view
}

export function updateRoute(store: MockStore, code: string, rawBody: unknown): RouteRecord {
  store.assertOpen()
  const record = store.state.routes.find((item) => item.code === code || item.id === code)
  if (!record) mockNotFound(`Route ${code}`)
  const body = asRecord(rawBody)
  if (body.name !== undefined && str(body.name) !== '') record.name = str(body.name)
  if (body.alias !== undefined) record.alias = str(body.alias)
  if (body.description !== undefined) record.description = str(body.description)
  if (body.path !== undefined && str(body.path) !== '') record.path = str(body.path)
  if (body.protocol !== undefined && str(body.protocol) !== '') record.protocol = str(body.protocol)
  if (body.operation !== undefined) record.operation = str(body.operation)
  if (body.tags !== undefined) {
    const tags = Array.isArray(body.tags) ? body.tags.map(String) : splitList(body.tags)
    record.tags = tags
    record.tagsText = tags.join(' · ')
  }
  const strategy = str(body.strategyType) || str(body.strategy)
  if (strategy !== '') record.strategy = strategy
  if (body.stickySession !== undefined) record.stickySession = parseFlag(body.stickySession, record.stickySession)
  if (body.healthFilter !== undefined) record.healthFilter = parseFlag(body.healthFilter, record.healthFilter)
  if (body.candidates !== undefined) {
    record.models = buildCandidateRows(store, body.candidates)
    const type = routeTypeOf(record.models)
    record.type = type.type
    record.typeLabel = type.typeLabel
  }
  record.hasUnpublishedChanges = true
  record.updatedAt = store.now()
  const view = toRouteRecord(record)
  store.state.routes = store.state.routes.map((item) => (item.id === view.id ? view : item))
  nextVersion(store, code, view, '保存草稿', 'draft')
  return view
}

export function publishRoute(store: MockStore, code: string): RouteRecord {
  store.assertOpen()
  const record = store.state.routes.find((item) => item.code === code || item.id === code)
  if (!record) mockNotFound(`Route ${code}`)
  if (!record.models.some((model) => model.status === 'enabled')) {
    mockBusiness('Cannot publish a route without enabled candidate models')
  }
  record.status = 'enabled'
  record.publishedBy = 'admin'
  record.publishedRouteSpec = {
    alias: record.alias,
    ingress: record.path,
    strategyType: record.strategy,
    models: record.models
  }
  record.hasUnpublishedChanges = false
  record.updatedAt = store.now()
  const view = toRouteRecord(record)
  store.state.routes = store.state.routes.map((item) => (item.id === view.id ? view : item))
  nextVersion(store, code, view, '发布路由', 'published')
  return view
}

export function setRouteStatus(store: MockStore, code: string, enabled: boolean): RouteRecord {
  store.assertOpen()
  const record = store.state.routes.find((item) => item.code === code || item.id === code)
  if (!record) mockNotFound(`Route ${code}`)
  if (record.status === 'draft') mockBusiness('Draft route must be published before enable/disable')
  record.status = enabled ? 'enabled' : 'disabled'
  record.updatedAt = store.now()
  const view = toRouteRecord(record)
  store.state.routes = store.state.routes.map((item) => (item.id === view.id ? view : item))
  return view
}

export function deleteRoute(store: MockStore, code: string): { ok: true } {
  store.assertOpen()
  const index = store.state.routes.findIndex((item) => item.code === code || item.id === code)
  if (index < 0) mockNotFound(`Route ${code}`)
  store.state.routes.splice(index, 1)
  delete store.state.routeVersions[code]
  return { ok: true }
}

export function listRouteVersions(store: MockStore, code: string): { items: RouteVersionVo[]; total: number } {
  const record = store.state.routes.find((item) => item.code === code || item.id === code)
  if (!record) mockNotFound(`Route ${code}`)
  const items = store.state.routeVersions[code] ?? []
  return { items, total: items.length }
}

export function rollbackRoute(store: MockStore, code: string): RouteRecord {
  store.assertOpen()
  const record = store.state.routes.find((item) => item.code === code || item.id === code)
  if (!record) mockNotFound(`Route ${code}`)
  record.status = 'enabled'
  record.hasUnpublishedChanges = false
  record.updatedAt = store.now()
  const view = toRouteRecord(record)
  store.state.routes = store.state.routes.map((item) => (item.id === view.id ? view : item))
  nextVersion(store, code, view, '回滚', 'published')
  return view
}

export function simulateRoute(store: MockStore, code: string): {
  requestId: string
  reply: string
  tokensIn: number
  tokensOut: number
  ttftMs: number
  latencyMs: number
  status: number
  routeCode: string
  modelCode: string
} {
  store.assertOpen()
  const record = store.state.routes.find((item) => item.code === code || item.id === code)
  if (!record) mockNotFound(`Route ${code}`)
  const candidate = record.models.find((model) => model.status === 'enabled') ?? record.models[0]
  if (!candidate) mockBusiness('Route has no candidate model to simulate')
  const model = store.state.models.find((item) => item.code === candidate.modelCode)
  const reply = `路由 ${record.name} 模拟调用成功：命中模型 ${candidate.modelName}（Mock）`
  return {
    requestId: store.nextId('dbg'),
    reply,
    tokensIn: 12,
    tokensOut: Math.ceil(reply.length / 4),
    ttftMs: 120,
    latencyMs: 268,
    status: 200,
    routeCode: record.code,
    modelCode: model?.code ?? candidate.modelCode
  }
}
