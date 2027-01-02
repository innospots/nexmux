import type { ClientEntity } from '../entity/client.entity.js'
import type { ClientAppKeyEntity } from '../entity/client-app-key.entity.js'
import type { ClientTemplateEntity } from '../entity/client-template.entity.js'

export interface ClientRouteGrant {
  routeId: string
  routeCode?: string
  enabled: boolean
}

export interface ClientQuotaRule {
  quotaRuleId: string
  name: string
  status: 'ENABLED' | 'DISABLED'
  quotaType: 'TOTAL' | 'PERIOD'
  metric: string
  limitValue: number
  cycle?: string | null
  cycleConfig?: Record<string, unknown> | null
  mode: 'SOFT' | 'HARD'
}

export interface ClientRateLimitRule {
  rateLimitRuleId: string
  name: string
  status: 'ENABLED' | 'DISABLED'
  limitType: 'RPM' | 'TPM' | 'CONCURRENCY'
  limitValue: number
  burst?: number | null
  scope?: string
  routeIds?: string[]
}

export interface ClientBillingPolicy {
  /** Optional SELL price book override mounted on the gateway (takes precedence over route/member). */
  sellPriceBookCode?: string | null
  /** Gateway-level billing multiplier (markup/discount), default 1. */
  billingMultiplier?: string
}

export interface ClientConfig {
  routeGrants: ClientRouteGrant[]
  quotaRules: ClientQuotaRule[]
  rateLimitRules: ClientRateLimitRule[]
  billingPolicy?: ClientBillingPolicy
  [key: string]: unknown
}

export interface ClientModel {
  clientId: string
  code: string
  name: string
  customerName: string | null
  gatewayType: string | null
  gatewayTypeLabel: string | null
  description: string | null
  externalProtocols: string[] | null
  externalPath: string | null
  allowModelList: boolean
  config: ClientConfig
  status: string
  expiresAt: string | null
  clientTemplateId: string | null
  lastUsedAt: string | null
  createdBy: string
  updatedBy: string
  createdAt: string
  updatedAt: string
}

export interface ClientAppKeyModel {
  appKeyId: string
  clientId: string
  name: string | null
  secretHint: string | null
  secretVersion: number
  isDefault: boolean
  status: string
  expiresAt: string | null
  lastUsedAt: string | null
  createdAt: string
  rotatedAt: string | null
  revokedAt: string | null
}

export interface ClientTemplateModel {
  clientTemplateId: string
  code: string
  name: string | null
  description: string | null
  snapshot: Record<string, unknown> | null
  createdBy: string
  createdAt: string
  updatedAt: string
}

export function toClientModel(entity: ClientEntity): ClientModel {
  return {
    clientId: entity.clientId,
    code: entity.code,
    name: entity.name,
    customerName: entity.customerName ?? null,
    gatewayType: entity.gatewayType ?? null,
    gatewayTypeLabel: entity.gatewayTypeLabel ?? null,
    description: entity.description ?? null,
    externalProtocols: entity.externalProtocolsJson ?? null,
    externalPath: entity.externalPath ?? null,
    allowModelList: entity.allowModelList,
    config: normalizeConfig(entity.configJson),
    status: entity.status,
    expiresAt: toIso(entity.expiresAt),
    clientTemplateId: entity.clientTemplateId ?? null,
    lastUsedAt: toIso(entity.lastUsedAt),
    createdBy: entity.createdBy,
    updatedBy: entity.updatedBy,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString()
  }
}

export function toClientAppKeyModel(entity: ClientAppKeyEntity): ClientAppKeyModel {
  return {
    appKeyId: entity.appKeyId,
    clientId: entity.clientId,
    name: entity.name ?? null,
    secretHint: entity.secretHint ?? null,
    secretVersion: entity.secretVersion,
    isDefault: entity.isDefault,
    status: entity.status,
    expiresAt: toIso(entity.expiresAt),
    lastUsedAt: toIso(entity.lastUsedAt),
    createdAt: entity.createdAt.toISOString(),
    rotatedAt: toIso(entity.rotatedAt),
    revokedAt: toIso(entity.revokedAt)
  }
}

export function toClientTemplateModel(entity: ClientTemplateEntity): ClientTemplateModel {
  return {
    clientTemplateId: entity.clientTemplateId,
    code: entity.code,
    name: entity.name ?? null,
    description: entity.description ?? null,
    snapshot: entity.snapshotJson ?? null,
    createdBy: entity.createdBy,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString()
  }
}

function normalizeConfig(config: Record<string, unknown> | null | undefined): ClientConfig {
  const raw = config ?? {}
  return {
    ...raw,
    routeGrants: Array.isArray(raw.routeGrants) ? (raw.routeGrants as ClientRouteGrant[]) : [],
    quotaRules: Array.isArray(raw.quotaRules) ? (raw.quotaRules as ClientQuotaRule[]) : [],
    rateLimitRules: Array.isArray(raw.rateLimitRules) ? (raw.rateLimitRules as ClientRateLimitRule[]) : []
  }
}

function toIso(value: Date | null | undefined): string | null {
  return value ? new Date(value).toISOString() : null
}
