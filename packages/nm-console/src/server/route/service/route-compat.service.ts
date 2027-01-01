import { BusinessError, ValidationError } from '@comlino/base'
import { RouteCodes, type RouteModel, type RouteMember } from '@nexmux/nm-core'
import type { ConsoleRuntime, ConsoleServices } from '../../runtime/console-runtime.js'
import { asRecord, splitList, str } from '../../shared/query.js'
import {
  ROUTE_STRATEGY_LABELS
} from '../domain/constant/route-labels.js'
import type { RouteListResult, RouteModelRowVo, RouteRecord, RouteVersionVo } from '../domain/vo/route.vo.js'
import {
  contextLabelOf,
  defaultGroupConfig,
  legacyMetaOf,
  modelIndexFromCatalog,
  resolveMemberCandidates,
  rulesFromLegacy,
  toRouteListResult,
  toRouteRecord,
  toRouteVersionVo,
  type ModelIndex,
  type RouteLegacyMeta,
  type StoredRouteConfig
} from './route-mapper.js'

interface ResolvedConfig {
  config: StoredRouteConfig
  type: string
  strategy: string
  remark: string
  description: string
  tags: string[]
  stickySession: boolean
  healthFilter: boolean
}

function rowsFromMembers(members: RouteMember[], index: ModelIndex): RouteModelRowVo[] {
  return members.map((member, position) => {
    const meta = index.get(member.providerModelId)
    const enabled = member.status !== 'DISABLED' && (meta?.enabled ?? true)
    return {
      modelCode: meta ? `${meta.providerCode}~${meta.upstreamModelId}` : member.providerModelId,
      modelName: meta?.displayName ?? meta?.upstreamModelId ?? member.providerModelId,
      providerSummary: meta ? `${meta.providerName} · ${meta.upstreamModelId}` : member.providerModelId,
      weight: member.weight ?? 100,
      priority: `P${member.priority ?? position}`,
      costRate: null,
      billingRate: null,
      status: enabled ? 'enabled' : 'disabled'
    } as RouteModelRowVo
  })
}

/** Legacy `/api/d/routes*` adapter over the canonical nm-core RouteService. */
export class RouteCompatService {
  constructor(
    private readonly runtime: ConsoleRuntime,
    private readonly services: ConsoleServices
  ) {}

  async list(query: Record<string, unknown>): Promise<RouteListResult & { page: number; pageSize: number }> {
    const index = await this.modelIndex()
    const routes = await this.services.route.list()
    const records = routes.map((route) => toRouteRecord(route, index))
    return toRouteListResult(records, query)
  }

  async getByCode(code: string): Promise<RouteRecord> {
    const index = await this.modelIndex()
    return toRouteRecord(await this.services.route.getByCode(code), index)
  }

  async create(rawBody: unknown): Promise<RouteRecord> {
    const body = asRecord(rawBody)
    const code = str(body.routeCode) || str(body.code).trim()
    const name = str(body.displayName) || str(body.name).trim()
    if (code === '') throw new ValidationError([{ field: 'routeCode', code: 'REQUIRED', message: 'routeCode is required' }])
    if (name === '') throw new ValidationError([{ field: 'name', code: 'REQUIRED', message: 'name is required' }])
    const alias = str(body.alias).trim() || code
    const index = await this.modelIndex()
    const resolved = await this.resolveConfig(body, undefined, index)
    const created = await this.services.route.create({
      code,
      name,
      alias,
      remark: resolved.remark,
      type: resolved.type,
      path: str(body.path) || '/v1/chat/completions',
      protocol: str(body.protocol) || 'openai-chat',
      operation: str(body.operation) || 'chat.completions',
      strategy: resolved.strategy,
      config: resolved.config
    })
    this.runtime.invalidateSnapshot()
    return toRouteRecord(created, index)
  }

  async update(code: string, rawBody: unknown): Promise<RouteRecord> {
    const body = asRecord(rawBody)
    const existing = await this.services.route.getByCode(code)
    const index = await this.modelIndex()
    const resolved = await this.resolveConfig(body, existing, index)
    const updated = await this.services.route.update(code, {
      ...(body.name !== undefined || body.displayName !== undefined
        ? { name: str(body.name) || str(body.displayName) || existing.name }
        : {}),
      ...(body.alias !== undefined ? { alias: str(body.alias) || existing.alias } : {}),
      remark: resolved.remark,
      type: resolved.type,
      ...(body.path !== undefined ? { path: str(body.path) || existing.path } : {}),
      ...(body.protocol !== undefined ? { protocol: str(body.protocol) || existing.protocol } : {}),
      ...(body.operation !== undefined ? { operation: str(body.operation) || existing.operation } : {}),
      strategy: resolved.strategy,
      config: resolved.config
    })
    this.runtime.invalidateSnapshot()
    return toRouteRecord(updated, index)
  }

  async publish(code: string, rawBody: unknown): Promise<RouteRecord> {
    const body = asRecord(rawBody)
    await this.services.route.publish(code, {
      ...(typeof body.summary === 'string' && body.summary !== '' ? { summary: body.summary } : {})
    })
    this.runtime.invalidateSnapshot()
    return this.getByCode(code)
  }

  async setStatus(code: string, status: 'ENABLED' | 'DISABLED'): Promise<RouteRecord> {
    const updated = await this.services.route.setStatus(code, status)
    this.runtime.invalidateSnapshot()
    const index = await this.modelIndex()
    return toRouteRecord(updated, index)
  }

  async delete(code: string): Promise<{ ok: true }> {
    await this.services.route.delete(code)
    this.runtime.invalidateSnapshot()
    return { ok: true }
  }

  async versions(code: string): Promise<{ items: RouteVersionVo[]; total: number }> {
    const list = await this.services.route.listVersions(code)
    const items = list.map(toRouteVersionVo)
    return { items, total: items.length }
  }

  async rollback(code: string, rawBody: unknown, rawQuery?: Record<string, unknown>): Promise<RouteRecord> {
    const body = asRecord(rawBody)
    const query = rawQuery ?? {}
    const rawVersion = body.version ?? body.targetVersion ?? query.version ?? query.targetVersion
    const target = Number(rawVersion)
    const versions = await this.services.route.listVersions(code)
    const version = Number.isInteger(target) && target > 0 ? target : (versions.at(-2)?.version ?? 1)
    await this.services.route.rollback(code, version, typeof body.summary === 'string' ? body.summary : undefined)
    this.runtime.invalidateSnapshot()
    return this.getByCode(code)
  }

  async simulate(code: string): Promise<{
    requestId: string
    reply: string
    tokensIn: number
    tokensOut: number
    ttftMs: number
    latencyMs: number
    status: number
    routeCode: string
    modelCode: string
    candidates: RouteMember[]
  }> {
    const simulation = await this.services.route.simulate(code)
    const index = await this.modelIndex()
    const first = simulation.candidates[0]
    const meta = first ? index.get(first.providerModelId) : undefined
    const modelCode = meta ? `${meta.providerCode}~${meta.upstreamModelId}` : (first?.providerModelId ?? '')
    if (first === undefined) {
      throw new BusinessError(RouteCodes.INVALID_CONFIG, { reason: 'no candidate model' })
    }
    const reply = `路由 ${simulation.routeCode} 模拟调用成功：命中模型 ${modelCode}`
    return {
      requestId: `sim_${Date.now().toString(36)}`,
      reply,
      tokensIn: 12,
      tokensOut: Math.ceil(reply.length / 4),
      ttftMs: 120,
      latencyMs: 268,
      status: 200,
      routeCode: simulation.routeCode,
      modelCode,
      candidates: simulation.candidates
    }
  }

  async modelIndex(): Promise<ModelIndex> {
    const providers = await this.services.providerQuery.list({ page: 1, pageSize: 200 })
    const entries: Array<{
      modelFamily: string
      providers: Array<{
        providerModelId: string
        providerCode: string
        providerName: string
        upstreamModelId: string
        enabled: boolean
        contextWindow: number | null
      }>
    }> = []
    const views = []
    for (const provider of providers.items) {
      const models = await this.services.providerModel.listByProvider(provider.code)
      for (const model of models) {
        views.push(model)
        entries.push({
          modelFamily: model.modelFamily,
          providers: [
            {
              providerModelId: model.providerModelId,
              providerCode: provider.code,
              providerName: provider.name,
              upstreamModelId: model.upstreamModelId,
              enabled: model.enabled,
              contextWindow: model.contextWindow ?? null
            }
          ]
        })
      }
    }
    return modelIndexFromCatalog(entries, views)
  }

  private async resolveConfig(
    body: Record<string, unknown>,
    existing: RouteModel | undefined,
    index: ModelIndex
  ): Promise<ResolvedConfig> {
    const existingConfig = (existing?.config ?? null) as StoredRouteConfig | null
    const existingLegacy = legacyMetaOf(existingConfig)
    const rawGroupInput = asRecord(body.groupConfig)
    const hasGroupInput = body.groupConfig !== undefined
    const hasCandidateInput = Array.isArray(body.candidates) || Array.isArray(rawGroupInput.members) || body.models !== undefined
    const canonicalInput = Array.isArray(asRecord(body.config).members) ? asRecord(body.config).members as Array<Record<string, unknown>> : undefined

    let rawCandidates: Array<Record<string, unknown>>
    if (Array.isArray(body.candidates)) {
      rawCandidates = body.candidates.map((item) => asRecord(item))
    } else if (Array.isArray(rawGroupInput.members)) {
      rawCandidates = rawGroupInput.members.map((item) => {
        const row = asRecord(item)
        return { ...row, status: row.enabled === false ? 'disabled' : 'enabled' }
      })
    } else if (Array.isArray(body.models)) {
      rawCandidates = body.models.map((item) => asRecord(item))
    } else if (canonicalInput !== undefined) {
      rawCandidates = canonicalInput
    } else if (hasCandidateInput) {
      rawCandidates = []
    } else if (existingConfig !== null) {
      rawCandidates = (existingConfig.members ?? []).map((member) => ({
        providerModelId: member.providerModelId,
        status: member.status === 'DISABLED' ? 'disabled' : 'enabled',
        weight: member.weight,
        priority: member.priority
      }))
    } else {
      rawCandidates = []
    }
    const resolved = resolveMemberCandidates(rawCandidates, index)
    if (resolved.unresolved.length > 0) {
      throw new BusinessError(RouteCodes.MEMBER_NOT_FOUND, { providerModelId: resolved.unresolved[0] })
    }
    const rows = resolved.rows.length > 0 ? resolved.rows : rowsFromMembers(existingConfig?.members ?? [], index)
    const baseGroup = existingLegacy.groupConfig ?? defaultGroupConfig(
      { remark: existing?.remark ?? null, strategy: existing?.strategy ?? 'FIXED' },
      rows
    )
    const mergedRawGroup = hasGroupInput ? { ...baseGroup, ...rawGroupInput } : baseGroup
    const strategy = str(body.strategyType) || str(body.strategy) || str(rawGroupInput.strategy) || str(mergedRawGroup.strategy) || existing?.strategy || 'FIXED'
    const rawRules = hasGroupInput && Array.isArray(rawGroupInput.rules) ? rawGroupInput.rules : mergedRawGroup.rules
    const rules = rulesFromLegacy(rawRules)
    const groupMembers = (resolved.rows.length > 0 ? resolved.rows : rows).map((row, position) => {
      const existingMember = Array.isArray(mergedRawGroup.members)
        ? mergedRawGroup.members.find((item) => item?.modelCode === row.modelCode)
        : undefined
      return {
        id: existingMember?.id ?? row.modelCode,
        modelCode: row.modelCode,
        modelName: row.modelName,
        providerSummary: row.providerSummary,
        enabled: row.status === 'enabled',
        reasoningMode: existingMember?.reasoningMode ?? '跟随路由组推理',
        contextLabel: contextLabelOf((index.get((resolved.members[position]?.providerModelId ?? ''))?.contextWindow) ?? 128000),
        note: existingMember?.note ?? '',
        passthrough: existingMember?.passthrough ?? '任意账号'
      }
    })
    const groupConfig = {
      ...mergedRawGroup,
      remark: str(mergedRawGroup.remark) || str(body.remark) || str(body.description) || existing?.remark || '',
      members: groupMembers,
      rules,
      strategy,
      strategyLabel: str(rawGroupInput.strategyLabel) || ROUTE_STRATEGY_LABELS[strategy] || strategy
    }
    const legacyType = str(body.type) || existingLegacy.type || (resolved.members.length > 1 ? 'pool' : 'single')
    const legacy: RouteLegacyMeta = {
      ...existingLegacy,
      groupConfig: groupConfig as unknown as RouteLegacyMeta['groupConfig'],
      candidates: resolved.members.map((member, position) => ({
        providerModelId: member.providerModelId,
        modelCode: resolved.rows[position]?.modelCode,
        status: member.status === 'DISABLED' ? 'disabled' : 'enabled',
        weight: member.weight,
        priority: member.priority
      })),
      tags: body.tags !== undefined ? splitList(body.tags) : (existingLegacy.tags ?? []),
      stickySession: body.stickySession !== undefined ? parseFlag(body.stickySession, false) : (existingLegacy.stickySession ?? false),
      healthFilter: body.healthFilter !== undefined ? parseFlag(body.healthFilter, true) : (existingLegacy.healthFilter ?? true),
      description: str(body.description) || existingLegacy.description || str(body.remark) || '',
      strategy,
      type: legacyType
    }
    const pricing = asRecord((body.config as Record<string, unknown> | undefined)?.pricing)
    const existingPricing = existingConfig?.pricing ?? undefined
    const config: StoredRouteConfig = {
      ...(existingConfig ?? {}),
      members: resolved.members,
      rules: rules as unknown[],
      ...(Object.keys(pricing).length > 0 ? { pricing } : existingConfig !== null && existingPricing !== undefined ? { pricing: existingPricing } : {}),
      legacy
    }
    return {
      config,
      type: legacyType,
      strategy,
      remark: groupConfig.remark,
      description: legacy.description ?? '',
      tags: legacy.tags ?? [],
      stickySession: legacy.stickySession === true,
      healthFilter: legacy.healthFilter === true
    }
  }
}

function parseFlag(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value
  if (value === 'on' || value === 'true' || value === '1') return true
  if (value === 'off' || value === 'false' || value === '0') return false
  return fallback
}

export function routeCodeOf(value: string): string {
  return value.trim()
}

