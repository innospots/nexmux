import { BusinessError, NotFoundError, ValidationError } from '@comlino/base'
import type { DatabaseService } from '@comlino/core/database'
import { ProviderModelRepository } from '../../provider/repository/provider.repository.js'
import { PricingService } from '../../pricing/service/pricing.service.js'
import { RouteCodes } from '../../shared/domain/status/nexmux.status.js'
import type { RouteEntity } from '../domain/entity/route.entity.js'
import {
  toRouteModel,
  toRouteVersionModel,
  type RouteConfig,
  type RouteMember,
  type RouteModel,
  type RouteVersionModel
} from '../domain/model/route.model.js'
import { RouteRepository, RouteVersionRepository } from '../repository/route.repository.js'

export interface RouteInput {
  code: string
  name: string
  alias: string
  remark?: string | null
  type?: string
  path?: string | null
  protocol?: string | null
  operation?: string | null
  strategy?: string
  config?: RouteConfig | null
}

export interface RoutePatch {
  name?: string
  alias?: string
  remark?: string | null
  type?: string
  path?: string | null
  protocol?: string | null
  operation?: string | null
  strategy?: string
  config?: RouteConfig | null
}

export interface PublishRouteInput {
  summary?: string
}

export interface RouteListQuery {
  keyword?: string
  status?: string
  modelFamily?: string
}

/** Route draft, validation, publish, rollback and lifecycle service. */
export class RouteService {
  private readonly routes: RouteRepository
  private readonly versions: RouteVersionRepository
  private readonly providerModels: ProviderModelRepository
  private readonly pricing: PricingService

  constructor(db: DatabaseService, actorId = 'system') {
    this.routes = new RouteRepository(db, actorId)
    this.versions = new RouteVersionRepository(db)
    this.providerModels = new ProviderModelRepository(db)
    this.pricing = new PricingService(db, actorId)
  }

  async list(query: RouteListQuery = {}): Promise<RouteModel[]> {
    const rows = await this.routes.findAll()
    const keyword = query.keyword?.trim().toLowerCase()
    return rows
      .filter((row) => (query.status ? row.status === query.status.toUpperCase() : true))
      .filter((row) => {
        if (!keyword) return true
        return (
          row.code.toLowerCase().includes(keyword) ||
          row.name.toLowerCase().includes(keyword) ||
          row.alias.toLowerCase().includes(keyword)
        )
      })
      .filter((row) => {
        if (!query.modelFamily) return true
        const config = row.configJson as unknown as RouteConfig | null
        return (config?.members ?? []).some((member) => member.providerModelId.length > 0)
      })
      .map(toRouteModel)
  }

  async getByCode(code: string): Promise<RouteModel> {
    return toRouteModel(await this.requireByCode(code))
  }

  async create(input: RouteInput): Promise<RouteModel> {
    this.validateText(input.code, 'code')
    this.validateText(input.name, 'name')
    this.validateText(input.alias, 'alias')
    await this.assertUnique(input.code, input.alias)
    const config = input.config ?? { members: [] }
    await this.validateConfig(config)
    const entity = await this.routes.create({
      code: input.code,
      name: input.name,
      alias: input.alias,
      remark: input.remark ?? null,
      type: input.type ?? 'single',
      path: input.path ?? '/v1/chat/completions',
      protocol: input.protocol ?? 'openai-chat',
      operation: input.operation ?? 'chat.completions',
      strategy: input.strategy ?? 'FIXED',
      status: 'DRAFT',
      configJson: config,
      hasUnpublishedChanges: true
    })
    return toRouteModel(entity)
  }

  async update(code: string, patch: RoutePatch): Promise<RouteModel> {
    const entity = await this.requireByCode(code)
    if (patch.alias !== undefined && patch.alias !== entity.alias) {
      const existing = await this.routes.findByAlias(patch.alias)
      if (existing) throw new BusinessError(RouteCodes.ALIAS_EXISTS, { alias: patch.alias })
    }
    if (patch.config != null) await this.validateConfig(patch.config)
    const data: Record<string, unknown> = { hasUnpublishedChanges: true }
    const fields: Array<[keyof RoutePatch, string]> = [
      ['name', 'name'],
      ['alias', 'alias'],
      ['remark', 'remark'],
      ['type', 'type'],
      ['path', 'path'],
      ['protocol', 'protocol'],
      ['operation', 'operation'],
      ['strategy', 'strategy'],
      ['config', 'configJson']
    ]
    for (const [inputKey, entityKey] of fields) {
      if (patch[inputKey] !== undefined) data[entityKey] = patch[inputKey]
    }
    return toRouteModel(await this.routes.update(entity.routeId, data))
  }

  async publish(code: string, input: PublishRouteInput = {}): Promise<RouteVersionModel> {
    const route = await this.requireByCode(code)
    const config: RouteConfig = (route.configJson as unknown as RouteConfig | null) ?? { members: [] }
    if (!Array.isArray(config.members) || config.members.length === 0) {
      throw new BusinessError(RouteCodes.INVALID_CONFIG, { reason: 'members required' })
    }
    await this.validateConfig(config)
    const existing = await this.versions.findByRoute(route.routeId)
    const nextVersion = (existing.at(-1)?.versionNo ?? 0) + 1
    const publishedAt = new Date()
    await this.archivePublished(existing)
    const snapshot = this.buildSnapshot(route, config, publishedAt)
    const version = await this.versions.create({
      routeId: route.routeId,
      versionNo: nextVersion,
      status: 'PUBLISHED',
      snapshotJson: snapshot,
      changeSummary: input.summary ?? null,
      basedOnVersion: route.currentRouteVersionId
        ? (existing.find((item) => item.routeVersionId === route.currentRouteVersionId)?.versionNo ?? null)
        : null,
      publishedAt
    })
    await this.routes.update(route.routeId, {
      status: 'ENABLED',
      currentRouteVersionId: version.routeVersionId,
      publishedAt,
      publishedBy: version.createdBy,
      hasUnpublishedChanges: false
    })
    return toRouteVersionModel(version)
  }

  async rollback(code: string, targetVersion: number, summary?: string): Promise<RouteVersionModel> {
    const route = await this.requireByCode(code)
    const existing = await this.versions.findByRoute(route.routeId)
    const target = existing.find((item) => item.versionNo === targetVersion)
    if (!target) throw new NotFoundError(RouteCodes.VERSION_NOT_FOUND, { code, version: targetVersion })
    const nextVersion = (existing.at(-1)?.versionNo ?? 0) + 1
    const publishedAt = new Date()
    await this.archivePublished(existing)
    const snapshot = { ...target.snapshotJson }
    const version = await this.versions.create({
      routeId: route.routeId,
      versionNo: nextVersion,
      status: 'PUBLISHED',
      snapshotJson: snapshot,
      changeSummary: summary ?? `rollback to v${targetVersion}`,
      basedOnVersion: targetVersion,
      publishedAt
    })
    const config = (snapshot.config as RouteConfig | undefined) ?? null
    const snapshotAlias = typeof snapshot.alias === 'string' && snapshot.alias !== '' ? snapshot.alias : route.alias
    if (snapshotAlias !== route.alias) {
      const aliasOwner = await this.routes.findByAlias(snapshotAlias)
      if (aliasOwner && aliasOwner.routeId !== route.routeId) {
        throw new BusinessError(RouteCodes.ALIAS_EXISTS, { alias: snapshotAlias })
      }
    }
    await this.routes.update(route.routeId, {
      status: 'ENABLED',
      ...(typeof snapshot.name === 'string' && snapshot.name !== '' ? { name: snapshot.name } : {}),
      alias: snapshotAlias,
      ...(typeof snapshot.type === 'string' && snapshot.type !== '' ? { type: snapshot.type } : {}),
      path: typeof snapshot.path === 'string' ? snapshot.path : null,
      protocol: typeof snapshot.protocol === 'string' ? snapshot.protocol : null,
      operation: typeof snapshot.operation === 'string' ? snapshot.operation : null,
      strategy: typeof snapshot.strategy === 'string' ? snapshot.strategy : null,
      configJson: config,
      currentRouteVersionId: version.routeVersionId,
      publishedAt,
      publishedBy: version.createdBy,
      hasUnpublishedChanges: false
    })
    return toRouteVersionModel(version)
  }

  async setStatus(code: string, status: 'ENABLED' | 'DISABLED'): Promise<RouteModel> {
    const route = await this.requireByCode(code)
    if (status === 'ENABLED' && !route.currentRouteVersionId) {
      throw new BusinessError(RouteCodes.INVALID_CONFIG, { reason: 'publish before enable' })
    }
    return toRouteModel(await this.routes.update(route.routeId, { status }))
  }

  async delete(code: string): Promise<void> {
    const route = await this.requireByCode(code)
    const versions = await this.versions.findByRoute(route.routeId)
    if (versions.length > 0) throw new BusinessError(RouteCodes.IN_USE, { code })
    await this.routes.delete(route.routeId)
  }

  async listVersions(code: string): Promise<RouteVersionModel[]> {
    const route = await this.requireByCode(code)
    return (await this.versions.findByRoute(route.routeId)).map(toRouteVersionModel)
  }

  async simulate(code: string): Promise<{ routeCode: string; alias: string; candidates: RouteMember[] }> {
    const route = await this.requireByCode(code)
    const config = (route.configJson as unknown as RouteConfig | null) ?? { members: [] }
    const candidates = [...config.members]
      .filter((member) => member.status !== 'DISABLED')
      .sort((left, right) => (left.order ?? 0) - (right.order ?? 0))
    return { routeCode: route.code, alias: route.alias, candidates }
  }

  private async validateConfig(config: RouteConfig): Promise<void> {
    const members = config.members
    if (!Array.isArray(members)) {
      throw new BusinessError(RouteCodes.INVALID_CONFIG, { reason: 'members must be an array' })
    }
    for (const member of members) {
      if (!member.providerModelId) {
        throw new BusinessError(RouteCodes.INVALID_CONFIG, { reason: 'providerModelId required' })
      }
      let model
      try {
        model = await this.providerModels.findById(member.providerModelId)
      } catch {
        throw new BusinessError(RouteCodes.MEMBER_NOT_FOUND, { providerModelId: member.providerModelId })
      }
      if (!model.enabled) {
        throw new BusinessError(RouteCodes.MEMBER_DISABLED, { providerModelId: member.providerModelId })
      }
      if (member.sellPriceBookCode) {
        await this.assertSellBook(member.sellPriceBookCode)
      }
    }
    const sellBookCode = config.pricing?.sellPriceBookCode
    if (sellBookCode) await this.assertSellBook(sellBookCode)
  }

  private async assertSellBook(code: string): Promise<void> {
    const exists = await this.pricing.hasPriceBook('MODEL_GATEWAY', 'SELL', code)
    if (!exists) throw new BusinessError(RouteCodes.PRICE_BOOK_INVALID, { sellPriceBookCode: code })
  }

  private async archivePublished(versions: Array<{ routeVersionId: string; status: string }>): Promise<void> {
    for (const version of versions) {
      if (version.status === 'PUBLISHED') {
        await this.versions.update(version.routeVersionId, { status: 'ARCHIVED' })
      }
    }
  }

  private buildSnapshot(route: RouteEntity, config: RouteConfig, publishedAt: Date): Record<string, unknown> {
    return {
      name: route.name,
      alias: route.alias,
      type: route.type,
      path: route.path ?? null,
      protocol: route.protocol ?? null,
      operation: route.operation ?? null,
      strategy: route.strategy ?? null,
      config,
      publishedAt: publishedAt.toISOString()
    }
  }

  private async assertUnique(code: string, alias: string): Promise<void> {
    if (await this.routes.findByCode(code)) throw new BusinessError(RouteCodes.CODE_EXISTS, { code })
    if (await this.routes.findByAlias(alias)) throw new BusinessError(RouteCodes.ALIAS_EXISTS, { alias })
  }

  private validateText(value: string, field: string): void {
    if (!value || value.trim().length === 0) {
      throw new ValidationError([{ field, code: 'REQUIRED', message: `${field} is required` }])
    }
  }

  private async requireByCode(code: string) {
    const route = await this.routes.findByCode(code)
    if (!route) throw new NotFoundError(RouteCodes.NOT_FOUND, { code })
    return route
  }
}
