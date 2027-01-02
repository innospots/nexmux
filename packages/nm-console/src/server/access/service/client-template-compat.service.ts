import { BusinessError, NotFoundError, ValidationError } from '@comlino/base'
import { AccessCodes, type ClientQuotaRule, type ClientRateLimitRule, type ClientTemplateModel } from '@nexmux/nm-core'
import type { ConsoleRuntime, ConsoleServices } from '../../runtime/console-runtime.js'
import { asRecord, splitList, str } from '../../shared/query.js'
import { clientLegacyOf, toClientRecord, toClientTemplateListResult, toClientTemplateRecord } from '../mapper/access.mapper.js'
import { quotaRulesFromSpec, rateLimitRulesFromSpec } from '../mapper/access-spec.mapper.js'
import { resolvePublicBaseUrl } from '../../shared/public-url.js'
import type { ClientRecord, ClientTemplateListResult, ClientTemplateRecord } from '../domain/vo/access.vo.js'

interface TemplateSnapshot {
  status?: 'ENABLED' | 'DISABLED'
  validityType?: 'days' | 'fixed' | 'never'
  validityDays?: number | null
  validityFixedDate?: string | null
  routeGrants?: Array<{ routeId: string; routeCode?: string; enabled: boolean }>
  quotaRules?: ClientQuotaRule[]
  rateLimitRules?: ClientRateLimitRule[]
  externalProtocols?: string[]
  externalPath?: string
  allowModelList?: boolean
  legacy?: Record<string, unknown>
  [key: string]: unknown
}

/** Legacy `/api/d/client-templates*` adapter over the canonical template service. */
export class ClientTemplateCompatService {
  constructor(
    private readonly runtime: ConsoleRuntime,
    private readonly services: ConsoleServices,
    private readonly requestOrigin?: string
  ) {}

  async list(query: Record<string, unknown>): Promise<ClientTemplateListResult & { page: number; pageSize: number }> {
    const templates = await this.services.clientTemplate.list()
    const clients = (await this.services.client.list({ page: 1, pageSize: 200 })).items
    return toClientTemplateListResult(
      templates.map((template) => toClientTemplateRecord(template, clients)),
      query
    )
  }

  async getByKey(key: string): Promise<ClientTemplateRecord> {
    const model = await this.requireModel(key)
    const clients = (await this.services.client.list({ page: 1, pageSize: 200 })).items
    return toClientTemplateRecord(model, clients)
  }

  async requireByKey(key: string): Promise<ClientTemplateModel> {
    return this.requireModel(key)
  }

  async create(rawBody: unknown): Promise<ClientTemplateRecord> {
    const body = asRecord(rawBody)
    const code = str(body.templateCode).trim()
    const name = str(body.displayName).trim()
    if (code === '') throw new ValidationError([{ field: 'templateCode', code: 'REQUIRED', message: 'templateCode is required' }])
    if (name === '') throw new ValidationError([{ field: 'displayName', code: 'REQUIRED', message: 'displayName is required' }])
    const routes = await this.services.route.list()
    const sourceCode = str(body.sourceClientCode).trim()
    let snapshot: TemplateSnapshot
    if (sourceCode !== '') {
      const source = await this.findClient(sourceCode)
      const legacy = clientLegacyOf(source.config)
      snapshot = {
        status: 'ENABLED',
        validityType: 'never',
        validityDays: null,
        validityFixedDate: null,
        routeGrants: source.config.routeGrants,
        quotaRules: source.config.quotaRules,
        rateLimitRules: source.config.rateLimitRules,
        externalProtocols: source.externalProtocols ?? ['openai-chat'],
        externalPath: source.externalPath ?? undefined,
        allowModelList: source.allowModelList,
        legacy: {
          ...legacy,
          tags: [],
          sourceClientCode: source.code,
          gatewayTypeLabel: source.gatewayTypeLabel ?? 'OpenAI Chat',
          description: source.description ?? '',
          authRoutes: grantsToRows(source.config.routeGrants, routes)
        }
      }
    } else {
      snapshot = this.snapshotFromBody(body, routes, {})
    }
    const created = await this.services.clientTemplate.create({
      code,
      name,
      description: str(body.description) || null,
      snapshot: snapshot as unknown as Record<string, unknown>
    })
    this.runtime.invalidateSnapshot()
    const clients = (await this.services.client.list({ page: 1, pageSize: 200 })).items
    return toClientTemplateRecord(created, clients)
  }

  async update(key: string, rawBody: unknown): Promise<ClientTemplateRecord> {
    const body = asRecord(rawBody)
    const existing = await this.requireModel(key)
    const routes = await this.services.route.list()
    const previous = (existing.snapshot ?? {}) as TemplateSnapshot
    const snapshot = this.snapshotFromBody(body, routes, previous)
    const updated = await this.services.clientTemplate.update(existing.code, {
      ...(body.displayName !== undefined ? { name: str(body.displayName) || existing.name } : {}),
      ...(body.description !== undefined ? { description: str(body.description) } : {}),
      snapshot: snapshot as unknown as Record<string, unknown>
    })
    this.runtime.invalidateSnapshot()
    const clients = (await this.services.client.list({ page: 1, pageSize: 200 })).items
    return toClientTemplateRecord(updated, clients)
  }

  async setStatus(key: string, enabled: boolean): Promise<ClientTemplateRecord> {
    const existing = await this.requireModel(key)
    const snapshot = { ...((existing.snapshot ?? {}) as TemplateSnapshot), status: enabled ? 'ENABLED' : 'DISABLED' }
    const updated = await this.services.clientTemplate.update(existing.code, { snapshot })
    this.runtime.invalidateSnapshot()
    const clients = (await this.services.client.list({ page: 1, pageSize: 200 })).items
    return toClientTemplateRecord(updated, clients)
  }

  async delete(key: string): Promise<{ id: string; code: string }> {
    const existing = await this.requireModel(key)
    await this.services.clientTemplate.delete(existing.code)
    this.runtime.invalidateSnapshot()
    return { id: existing.clientTemplateId, code: existing.code }
  }

  async createdClients(key: string): Promise<ClientRecord[]> {
    const template = await this.requireModel(key)
    const clients = (await this.services.client.list({ page: 1, pageSize: 200 })).items
    const routes = await this.services.route.list()
    const entryBaseUrl = await resolvePublicBaseUrl(this.runtime, this.requestOrigin)
    const result: ClientRecord[] = []
    for (const client of clients) {
      const legacy = clientLegacyOf(client.config)
      if (legacy.sourceTemplateId !== template.clientTemplateId && legacy.sourceTemplateCode !== template.code) continue
      const keys = await this.services.clientAppKey.list(client.code)
      result.push(toClientRecord(client, keys, routes, new Date(), entryBaseUrl))
    }
    return result
  }

  private snapshotFromBody(
    body: Record<string, unknown>,
    routes: Awaited<ReturnType<ConsoleServices['route']['list']>>,
    previous: TemplateSnapshot
  ): TemplateSnapshot {
    const routeIds = body.routeIds !== undefined ? body.routeIds : previous.routeGrants?.map((grant) => grant.routeId)
    const grants = routeIds === undefined ? (previous.routeGrants ?? []) : resolveGrants(routeIds, routes)
    const quotaRules =
      body.quotaSpec !== undefined ? quotaRulesFromSpec(body.quotaSpec) : (previous.quotaRules ?? [])
    const rateLimitRules =
      body.rateLimitSpec !== undefined ? rateLimitRulesFromSpec(body.rateLimitSpec) : (previous.rateLimitRules ?? [])
    const validityRaw = body.validityType ?? previous.validityType ?? 'days'
    const validityType = validityRaw === 'fixed' || validityRaw === 'never' ? validityRaw : 'days'
    const validityDays = validityType === 'days' ? Number(body.validityDays ?? previous.validityDays ?? 365) || 365 : null
    const validityFixedDate = validityType === 'fixed' ? str(body.validityFixedDate ?? previous.validityFixedDate) || null : null
    const previousLegacy = (previous.legacy ?? {}) as Record<string, unknown>
    const legacy: Record<string, unknown> = {
      ...previousLegacy,
      ...(body.tags !== undefined ? { tags: parseTags(body.tags) } : {}),
      ...(body.gatewayTypeLabel !== undefined ? { gatewayTypeLabel: str(body.gatewayTypeLabel) } : {}),
      routeGroupSummary: previousLegacy.routeGroupSummary ?? '',
      authRoutes: grantsToRows(grants, routes)
    }
    return {
      ...previous,
      status: previous.status ?? 'ENABLED',
      validityType,
      validityDays,
      validityFixedDate,
      routeGrants: grants,
      quotaRules,
      rateLimitRules,
      externalProtocols: previous.externalProtocols,
      externalPath: previous.externalPath,
      allowModelList: body.allowModelList !== undefined ? body.allowModelList === true : (previous.allowModelList ?? true),
      legacy
    }
  }

  private async requireModel(key: string): Promise<ClientTemplateModel> {
    const decoded = decodeURIComponent(key)
    const templates = await this.services.clientTemplate.list()
    const found = templates.find((template) => template.code === decoded || template.clientTemplateId === decoded)
    if (found === undefined) throw new NotFoundError(AccessCodes.TEMPLATE_NOT_FOUND, { code: key })
    return found
  }

  private async findClient(code: string) {
    const page = await this.services.client.list({ page: 1, pageSize: 200 })
    const found = page.items.find((client) => client.code === code || client.clientId === code)
    if (found === undefined) throw new NotFoundError(AccessCodes.CLIENT_NOT_FOUND, { code })
    return found
  }
}

function parseTags(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map(String) : splitList(raw)
}

function resolveGrants(rawIds: unknown, routes: Awaited<ReturnType<ConsoleServices['route']['list']>>) {
  const ids = Array.isArray(rawIds) ? rawIds.map(String) : splitList(rawIds)
  const byId = new Map<string, (typeof routes)[number]>()
  for (const route of routes) {
    byId.set(route.routeId, route)
    byId.set(route.code, route)
  }
  return ids.map((id) => {
    const route = byId.get(id)
    if (route === undefined) throw new BusinessError(AccessCodes.ROUTE_NOT_FOUND, { routeId: id })
    return { routeId: route.routeId, routeCode: route.code, enabled: true }
  })
}

function grantsToRows(
  grants: Array<{ routeId: string; routeCode?: string; enabled: boolean }>,
  routes: Awaited<ReturnType<ConsoleServices['route']['list']>>
) {
  const byId = new Map<string, (typeof routes)[number]>()
  for (const route of routes) {
    byId.set(route.routeId, route)
    byId.set(route.code, route)
  }
  return grants.flatMap((grant) => {
    const route = byId.get(grant.routeId) ?? (grant.routeCode ? byId.get(grant.routeCode) : undefined)
    if (route === undefined) return []
    return [
      {
        routeId: route.routeId,
        code: route.code,
        name: route.name,
        alias: route.alias,
        typeLabel: (route.config?.members?.length ?? 0) > 1 ? '多模型池' : '单模型',
        path: route.path ?? '/v1/chat/completions'
      }
    ]
  })
}
