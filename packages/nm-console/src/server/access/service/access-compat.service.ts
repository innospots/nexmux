import { BusinessError, NotFoundError, ValidationError } from '@comlino/base'
import {
  AccessCodes,
  type ClientConfig,
  type ClientModel,
  type ClientQuotaRule,
  type ClientRateLimitRule,
  type RouteModel
} from '@nexmux/nm-core'
import type { ConsoleRuntime, ConsoleServices } from '../../runtime/console-runtime.js'
import { asRecord, splitList, str } from '../../shared/query.js'
import {
  addDays,
  appKeyVoOf,
  clientLegacyOf,
  grantsFromRouteIds,
  normalizeProtocols,
  parseExpiresAt,
  toClientListResult,
  toClientRecord
} from '../mapper/access.mapper.js'
import { quotaRulesFromSpec, rateLimitRulesFromSpec } from '../mapper/access-spec.mapper.js'
import type {
  ClientAppKeyCreateResultVo,
  ClientAppKeyRotateResultVo,
  ClientCreateResultVo,
  ClientListResult,
  ClientRecord,
  ClientRotateResultVo
} from '../domain/vo/access.vo.js'
import { ClientTemplateCompatService } from './client-template-compat.service.js'

interface TemplateSnapshot {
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
}

/** Legacy `/api/d/clients*` adapter over the canonical access services. */
export class AccessCompatService {
  private readonly templates: ClientTemplateCompatService

  constructor(
    private readonly runtime: ConsoleRuntime,
    private readonly services: ConsoleServices
  ) {
    this.templates = new ClientTemplateCompatService(runtime, services)
  }

  async list(query: Record<string, unknown>): Promise<ClientListResult & { page: number; pageSize: number }> {
    const routes = await this.services.route.list()
    const clients = await this.allClients()
    const records: ClientRecord[] = []
    for (const client of clients) {
      const keys = await this.services.clientAppKey.list(client.code)
      records.push(toClientRecord(client, keys, routes))
    }
    return toClientListResult(records, query)
  }

  async getByKey(key: string): Promise<ClientRecord> {
    return this.recordOf(await this.requireClient(key))
  }

  async create(rawBody: unknown): Promise<ClientCreateResultVo> {
    const body = asRecord(rawBody)
    const code = str(body.clientCode).trim()
    const name = str(body.displayName).trim()
    if (code === '') throw new ValidationError([{ field: 'clientCode', code: 'REQUIRED', message: 'clientCode is required' }])
    if (name === '') throw new ValidationError([{ field: 'displayName', code: 'REQUIRED', message: 'displayName is required' }])
    const routes = await this.services.route.list()
    const templateCode = str(body.sourceTemplateCode).trim()
    const template = templateCode === '' ? undefined : await this.templates.requireByKey(templateCode)
    const snapshot = (template?.snapshot ?? {}) as TemplateSnapshot
    const routeIds = template !== undefined ? (snapshot.routeGrants ?? []).map((grant) => grant.routeId) : body.routeIds
    const config: ClientConfig = {
      routeGrants: routeIds === undefined ? [] : resolveGrants(routeIds, routes),
      quotaRules:
        template !== undefined
          ? (snapshot.quotaRules ?? [])
          : body.quotaSpec !== undefined
            ? quotaRulesFromSpec(body.quotaSpec)
            : [],
      rateLimitRules:
        template !== undefined
          ? (snapshot.rateLimitRules ?? [])
          : body.rateLimitSpec !== undefined
            ? rateLimitRulesFromSpec(body.rateLimitSpec)
            : [],
      legacy: buildLegacy(
        {},
        body,
        template !== undefined
          ? {
              sourceTemplateId: template.clientTemplateId,
              sourceTemplateCode: template.code,
              sourceTemplateName: template.name ?? template.code
            }
          : {}
      )
    }
    const expiresAt =
      template !== undefined
        ? expiryFromTemplate(snapshot)
        : body.expiresAt !== undefined
          ? parseExpiresAt(body.expiresAt)
          : null
    const protocols =
      template !== undefined && snapshot.externalProtocols !== undefined
        ? snapshot.externalProtocols
        : normalizeProtocols(body.externalProtocols ?? body.externalProtocol, str(body.gatewayTypeLabel) || 'OpenAI Chat')
    const issued = await this.services.clientOnboarding.onboard({
      code,
      name,
      description: str(body.description),
      customerName: str(body.customerName) || '通用客户',
      gatewayTypeLabel: str(body.gatewayTypeLabel) || 'OpenAI Chat',
      externalProtocols: protocols,
      externalPath: str(body.externalPath) || (snapshot.externalPath ?? null),
      allowModelList:
        body.allowModelList !== undefined ? body.allowModelList === true : (snapshot.allowModelList ?? true),
      expiresAt,
      clientTemplateId: template?.clientTemplateId ?? null,
      config
    })
    this.runtime.invalidateSnapshot()
    return { client: await this.recordOf(issued.client), appKeyPlaintext: issued.appKeyPlaintext }
  }

  async update(key: string, rawBody: unknown): Promise<ClientRecord> {
    const body = asRecord(rawBody)
    const existing = await this.requireClient(key)
    const routes = await this.services.route.list()
    const config: ClientConfig = { ...existing.config }
    const legacy = { ...clientLegacyOf(existing.config) }
    if (body.tags !== undefined) legacy.tags = parseTags(body.tags)
    if (body.customerName !== undefined) legacy.customerName = str(body.customerName)
    if (body.gatewayTypeLabel !== undefined) legacy.gatewayTypeLabel = str(body.gatewayTypeLabel)
    config.legacy = buildLegacy(legacy, body, {})
    if (body.routeIds !== undefined) config.routeGrants = resolveGrants(body.routeIds, routes)
    if (body.quotaSpec !== undefined) {
      config.quotaRules = quotaRulesFromSpec(body.quotaSpec, existing.config.quotaRules)
    }
    if (body.rateLimitSpec !== undefined) {
      config.rateLimitRules = rateLimitRulesFromSpec(body.rateLimitSpec, existing.config.rateLimitRules)
    }
    const patch: Record<string, unknown> = { config }
    if (body.displayName !== undefined || body.name !== undefined) {
      patch.name = str(body.displayName) || str(body.name) || existing.name
    }
    if (body.description !== undefined) patch.description = str(body.description)
    if (body.customerName !== undefined) patch.customerName = str(body.customerName)
    if (body.gatewayTypeLabel !== undefined) patch.gatewayTypeLabel = str(body.gatewayTypeLabel)
    if (body.externalProtocols !== undefined || body.externalProtocol !== undefined) {
      patch.externalProtocols = normalizeProtocols(
        body.externalProtocols ?? body.externalProtocol,
        existing.gatewayTypeLabel ?? 'OpenAI Chat'
      )
    }
    if (body.externalPath !== undefined) patch.externalPath = str(body.externalPath)
    if (body.allowModelList !== undefined) patch.allowModelList = body.allowModelList === true
    if (body.expiresAt !== undefined) patch.expiresAt = parseExpiresAt(body.expiresAt)
    const updated = await this.services.client.update(existing.code, patch)
    this.runtime.invalidateSnapshot()
    return this.recordOf(updated)
  }

  async setStatus(key: string, enabled: boolean): Promise<ClientRecord> {
    const existing = await this.requireClient(key)
    const updated = await this.services.client.setStatus(existing.code, enabled ? 'ENABLED' : 'DISABLED')
    this.runtime.invalidateSnapshot()
    return this.recordOf(updated)
  }

  async delete(key: string): Promise<{ ok: true }> {
    const existing = await this.requireClient(key)
    await this.services.client.delete(existing.code)
    this.runtime.invalidateSnapshot()
    return { ok: true }
  }

  async saveRouteGrants(key: string, rawBody: unknown): Promise<ClientRecord> {
    const existing = await this.requireClient(key)
    const body = asRecord(rawBody)
    const routes = await this.services.route.list()
    const updated = await this.services.client.saveRouteGrants(existing.code, resolveGrants(body.routeIds, routes))
    this.runtime.invalidateSnapshot()
    return this.recordOf(updated)
  }

  async createAppKey(key: string, rawBody: unknown): Promise<ClientAppKeyCreateResultVo> {
    const existing = await this.requireClient(key)
    const body = asRecord(rawBody)
    const issued = await this.services.clientAppKey.create(existing.code, {
      ...(body.name !== undefined ? { name: str(body.name).trim() || null } : {}),
      ...(body.expiresAt !== undefined ? { expiresAt: parseExpiresAt(body.expiresAt) } : {})
    })
    this.runtime.invalidateSnapshot()
    return {
      client: await this.recordOf(existing),
      appKey: appKeyVoOf(issued.appKey),
      appKeyPlaintext: issued.plaintext
    }
  }

  async rotateDefaultAppKey(key: string): Promise<ClientRotateResultVo> {
    const existing = await this.requireClient(key)
    const keys = await this.services.clientAppKey.list(existing.code)
    const target = keys.find((item) => item.isDefault) ?? keys[0]
    if (target === undefined) throw new NotFoundError(AccessCodes.APP_KEY_NOT_FOUND, { clientCode: existing.code })
    const rotated = await this.services.clientAppKey.rotate(existing.code, target.appKeyId)
    this.runtime.invalidateSnapshot()
    return {
      clientId: existing.clientId,
      appKeyPlaintext: rotated.plaintext,
      appKeyVersion: rotated.appKey.secretVersion
    }
  }

  async rotateAppKeyById(key: string, rawKeyId: string): Promise<ClientAppKeyRotateResultVo> {
    const existing = await this.requireClient(key)
    const rotated = await this.services.clientAppKey.rotate(existing.code, decodeURIComponent(rawKeyId))
    this.runtime.invalidateSnapshot()
    return {
      clientId: existing.clientId,
      keyId: rotated.appKey.appKeyId,
      appKeyPlaintext: rotated.plaintext,
      appKeyVersion: rotated.appKey.secretVersion
    }
  }

  async revokeAppKey(
    key: string,
    rawKeyId: string
  ): Promise<{ clientId: string; keyId: string; appKey: ReturnType<typeof appKeyVoOf> }> {
    const existing = await this.requireClient(key)
    const revoked = await this.services.clientAppKey.revoke(existing.code, decodeURIComponent(rawKeyId))
    this.runtime.invalidateSnapshot()
    return { clientId: existing.clientId, keyId: revoked.appKeyId, appKey: appKeyVoOf(revoked) }
  }

  async recordOf(model: ClientModel): Promise<ClientRecord> {
    const routes = await this.services.route.list()
    const keys = await this.services.clientAppKey.list(model.code)
    return toClientRecord(model, keys, routes)
  }

  private async allClients(): Promise<ClientModel[]> {
    return (await this.services.client.list({ page: 1, pageSize: 200 })).items
  }

  private async requireClient(key: string): Promise<ClientModel> {
    const decoded = decodeURIComponent(key)
    const clients = await this.allClients()
    const found = clients.find((client) => client.code === decoded || client.clientId === decoded)
    if (found === undefined) throw new NotFoundError(AccessCodes.CLIENT_NOT_FOUND, { clientCode: key })
    return found
  }
}

function parseTags(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map(String) : splitList(raw)
}

function buildLegacy(
  base: Record<string, unknown>,
  body: Record<string, unknown>,
  templateMeta: Record<string, unknown>
): Record<string, unknown> {
  const legacy: Record<string, unknown> = { ...base, ...templateMeta }
  if (body.tags !== undefined) legacy.tags = parseTags(body.tags)
  if (body.customerName !== undefined) legacy.customerName = str(body.customerName)
  if (body.gatewayTypeLabel !== undefined) legacy.gatewayTypeLabel = str(body.gatewayTypeLabel)
  if (body.routeGroupCode !== undefined) legacy.routeGroupCode = str(body.routeGroupCode)
  if (body.routeGroupName !== undefined) legacy.routeGroupName = str(body.routeGroupName)
  return legacy
}

function resolveGrants(rawIds: unknown, routes: RouteModel[]) {
  const resolved = grantsFromRouteIds(rawIds, routes)
  if (resolved.missing.length > 0) {
    throw new BusinessError(AccessCodes.ROUTE_NOT_FOUND, { routeId: resolved.missing[0] })
  }
  return resolved.grants
}

function expiryFromTemplate(snapshot: TemplateSnapshot): Date | null {
  if (snapshot.validityType === 'never') return null
  if (snapshot.validityType === 'fixed') {
    const parsed = parseExpiresAt(snapshot.validityFixedDate ?? '')
    return parsed ? new Date(`${parsed.toISOString().slice(0, 10)}T23:59:00Z`) : null
  }
  const days = Number(snapshot.validityDays ?? 365) || 365
  return addDays(new Date(), days)
}
