import { BusinessError, NotFoundError, ValidationError } from '@comlino/base'
import type { DatabaseService } from '@comlino/core/database'
import { RouteRepository } from '../../route/repository/route.repository.js'
import { AccessCodes } from '../../shared/domain/status/nexmux.status.js'
import {
  normalizeConfig,
  validateQuotaRules,
  validateRateLimitRules,
  validateRouteGrants
} from '../domain/model/client-config.validator.js'
import {
  toClientModel,
  type ClientConfig,
  type ClientModel,
  type ClientQuotaRule,
  type ClientRateLimitRule,
  type ClientRouteGrant
} from '../domain/model/client.model.js'
import { ClientAppKeyRepository, ClientRepository } from '../repository/client.repository.js'

export interface CreateClientInput {
  code: string
  name: string
  customerName?: string | null
  gatewayType?: string | null
  gatewayTypeLabel?: string | null
  description?: string | null
  externalProtocols?: string[] | null
  externalPath?: string | null
  allowModelList?: boolean
  expiresAt?: Date | null
  clientTemplateId?: string | null
  config?: Partial<ClientConfig> | null
}

export interface UpdateClientInput extends Omit<Partial<CreateClientInput>, 'code'> {}

export interface ClientListQuery {
  keyword?: string
  status?: string
  page?: number
  pageSize?: number
}

/** Client/gateway configuration lifecycle and route-grant validation. */
export class ClientService {
  private readonly clients: ClientRepository
  private readonly appKeys: ClientAppKeyRepository
  private readonly routes: RouteRepository
  private readonly db: DatabaseService

  constructor(db: DatabaseService, actorId = 'system') {
    this.db = db
    this.clients = new ClientRepository(db, actorId)
    this.appKeys = new ClientAppKeyRepository(db)
    this.routes = new RouteRepository(db, actorId)
  }

  async list(query: ClientListQuery = {}): Promise<{ items: ClientModel[]; total: number; page: number; pageSize: number }> {
    const all = await this.clients.findAll()
    const keyword = query.keyword?.trim().toLowerCase()
    const filtered = all
      .filter((row) => (query.status ? row.status === query.status.toUpperCase() : true))
      .filter((row) => {
        if (!keyword) return true
        return row.code.toLowerCase().includes(keyword) || row.name.toLowerCase().includes(keyword)
      })
      .map(toClientModel)
    const page = Math.max(1, query.page ?? 1)
    const pageSize = Math.min(200, Math.max(1, query.pageSize ?? 20))
    const start = (page - 1) * pageSize
    return { items: filtered.slice(start, start + pageSize), total: filtered.length, page, pageSize }
  }

  async getByCode(code: string): Promise<ClientModel> {
    const entity = await this.clients.findByCode(code)
    if (!entity) throw new NotFoundError(AccessCodes.CLIENT_NOT_FOUND, { code })
    return toClientModel(entity)
  }

  async create(input: CreateClientInput): Promise<ClientModel> {
    this.validateCode(input.code)
    if (!input.name || input.name.trim().length === 0) {
      throw new ValidationError([{ field: 'name', code: 'REQUIRED', message: 'name is required' }])
    }
    if (await this.clients.findByCode(input.code)) {
      throw new BusinessError(AccessCodes.CLIENT_CODE_EXISTS, { code: input.code })
    }
    const config = normalizeConfig(input.config)
    await this.validateRouteGrants(config.routeGrants)
    const entity = await this.clients.create({
      code: input.code,
      name: input.name,
      customerName: input.customerName ?? null,
      gatewayType: input.gatewayType ?? null,
      gatewayTypeLabel: input.gatewayTypeLabel ?? null,
      description: input.description ?? null,
      externalProtocolsJson: input.externalProtocols ?? null,
      externalPath: input.externalPath ?? null,
      allowModelList: input.allowModelList ?? false,
      configJson: config,
      status: 'ENABLED',
      expiresAt: input.expiresAt ?? null,
      clientTemplateId: input.clientTemplateId ?? null
    })
    return toClientModel(entity)
  }

  async update(code: string, patch: UpdateClientInput): Promise<ClientModel> {
    const entity = await this.requireByCode(code)
    const data: Record<string, unknown> = {}
    const directFields: Array<[keyof UpdateClientInput, string]> = [
      ['name', 'name'],
      ['customerName', 'customerName'],
      ['gatewayType', 'gatewayType'],
      ['gatewayTypeLabel', 'gatewayTypeLabel'],
      ['description', 'description'],
      ['externalPath', 'externalPath'],
      ['allowModelList', 'allowModelList'],
      ['expiresAt', 'expiresAt'],
      ['clientTemplateId', 'clientTemplateId']
    ]
    for (const [inputKey, entityKey] of directFields) {
      if (patch[inputKey] !== undefined) data[entityKey] = patch[inputKey]
    }
    if (patch.externalProtocols !== undefined) data.externalProtocolsJson = patch.externalProtocols
    if (patch.config !== undefined) {
      const config = normalizeConfig(patch.config)
      await this.validateRouteGrants(config.routeGrants)
      data.configJson = config
    }
    return toClientModel(await this.clients.update(entity.clientId, data))
  }

  async setStatus(code: string, status: 'ENABLED' | 'DISABLED'): Promise<ClientModel> {
    const entity = await this.requireByCode(code)
    return toClientModel(await this.clients.update(entity.clientId, { status }))
  }

  async delete(code: string): Promise<void> {
    const entity = await this.requireByCode(code)
    const keys = await this.appKeys.findByClient(entity.clientId)
    for (const key of keys) await this.appKeys.delete(key.appKeyId)
    await this.clients.delete(entity.clientId)
  }

  async saveRouteGrants(code: string, grants: ClientRouteGrant[]): Promise<ClientModel> {
    validateRouteGrants(grants)
    await this.validateRouteGrants(grants)
    return this.patchConfig(code, { routeGrants: grants })
  }

  async saveQuotaRules(code: string, rules: ClientQuotaRule[]): Promise<ClientModel> {
    validateQuotaRules(rules)
    return this.patchConfig(code, { quotaRules: rules })
  }

  async saveRateLimitRules(code: string, rules: ClientRateLimitRule[]): Promise<ClientModel> {
    validateRateLimitRules(rules)
    return this.patchConfig(code, { rateLimitRules: rules })
  }

  private async patchConfig(code: string, patch: Partial<ClientConfig>): Promise<ClientModel> {
    const entity = await this.requireByCode(code)
    const current = normalizeConfig(entity.configJson as Partial<ClientConfig> | null)
    const next = normalizeConfig({ ...current, ...patch })
    return toClientModel(await this.clients.update(entity.clientId, { configJson: next }))
  }

  private async validateRouteGrants(grants: ClientRouteGrant[]): Promise<void> {
    for (const grant of grants) {
      try {
        await this.routes.findById(grant.routeId)
      } catch {
        throw new BusinessError(AccessCodes.ROUTE_NOT_FOUND, { routeId: grant.routeId })
      }
    }
  }

  private validateCode(code: string): void {
    if (!/^[a-z0-9][a-z0-9._-]{1,63}$/i.test(code)) {
      throw new ValidationError([{ field: 'code', code: 'INVALID', message: 'invalid client code' }])
    }
  }

  private async requireByCode(code: string) {
    const entity = await this.clients.findByCode(code)
    if (!entity) throw new NotFoundError(AccessCodes.CLIENT_NOT_FOUND, { code })
    return entity
  }
}
