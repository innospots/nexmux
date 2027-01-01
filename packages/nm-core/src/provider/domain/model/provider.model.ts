import type { ProviderEntity } from '../entity/provider.entity.js'
import type { ProviderCredentialEntity } from '../entity/provider-credential.entity.js'
import type { ProviderModelEntity } from '../entity/provider-model.entity.js'

export interface ProviderModel {
  providerId: string
  code: string
  name: string
  icon: string | null
  category: string | null
  description: string | null
  protocol: string
  baseUrl: string
  status: string
  keyStatus: string
  available: boolean
  healthStatus: string
  healthCheckedAt: string | null
  modelsSyncedAt: string | null
  sourceTemplate: string | null
  advanced: Record<string, unknown> | null
  createdBy: string
  updatedBy: string
  createdAt: string
  updatedAt: string
}

export interface ProviderModelView {
  providerModelId: string
  providerId: string
  upstreamModelId: string
  modelFamily: string
  displayName: string | null
  series: string | null
  contextWindow: number | null
  maxOutput: number | null
  enabled: boolean
  isCustom: boolean
  syncedAt: string | null
  config: Record<string, unknown> | null
  costPriceBookCode: string | null
  costRate: string | null
  createdAt: string
  updatedAt: string
}

export interface ProviderCredentialView {
  credentialId: string
  providerId: string
  name: string | null
  secretHint: string | null
  keyVersion: number
  weight: number
  priority: number | null
  status: string
  expiresAt: string | null
  lastUsedAt: string | null
  lastVerifiedAt: string | null
}

export function toProviderModel(entity: ProviderEntity): ProviderModel {
  return {
    providerId: entity.providerId,
    code: entity.code,
    name: entity.name,
    icon: entity.icon ?? null,
    category: entity.category ?? null,
    description: entity.description ?? null,
    protocol: entity.protocol,
    baseUrl: entity.baseUrl,
    status: entity.status,
    keyStatus: entity.keyStatus,
    available: entity.available,
    healthStatus: entity.healthStatus,
    healthCheckedAt: toIso(entity.healthCheckedAt),
    modelsSyncedAt: toIso(entity.modelsSyncedAt),
    sourceTemplate: entity.sourceTemplate ?? null,
    advanced: entity.advancedJson ?? null,
    createdBy: entity.createdBy,
    updatedBy: entity.updatedBy,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString()
  }
}

export function toProviderModelView(entity: ProviderModelEntity): ProviderModelView {
  return {
    providerModelId: entity.providerModelId,
    providerId: entity.providerId,
    upstreamModelId: entity.upstreamModelId,
    modelFamily: entity.modelFamily,
    displayName: entity.displayName ?? null,
    series: entity.series ?? null,
    contextWindow: entity.contextWindow ?? null,
    maxOutput: entity.maxOutput ?? null,
    enabled: entity.enabled,
    isCustom: entity.isCustom,
    syncedAt: toIso(entity.syncedAt),
    config: entity.configJson ?? null,
    costPriceBookCode: entity.costPriceBookCode ?? null,
    costRate: entity.costRate ?? null,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString()
  }
}

export function toProviderCredentialView(entity: ProviderCredentialEntity): ProviderCredentialView {
  return {
    credentialId: entity.credentialId,
    providerId: entity.providerId,
    name: entity.name ?? null,
    secretHint: entity.secretHint ?? null,
    keyVersion: entity.keyVersion,
    weight: entity.weight,
    priority: entity.priority ?? null,
    status: entity.status,
    expiresAt: toIso(entity.expiresAt),
    lastUsedAt: toIso(entity.lastUsedAt),
    lastVerifiedAt: toIso(entity.lastVerifiedAt)
  }
}

function toIso(value: Date | null | undefined): string | null {
  return value ? new Date(value).toISOString() : null
}
