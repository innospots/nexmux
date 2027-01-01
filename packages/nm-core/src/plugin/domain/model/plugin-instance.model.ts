import type { PluginInstanceEntity } from '../entity/plugin-instance.entity.js'

export interface PluginInstanceModel {
  pluginInstanceId: string
  pluginId: string
  pluginVersion: string | null
  artifactDigest: string | null
  instanceKey: string
  displayName: string | null
  status: string
  config: Record<string, unknown>
  secretKeys: string[]
  auth: Record<string, unknown> | null
  lastError: string | null
  installedAt: string | null
  configuredAt: string | null
  authorizedAt: string | null
  updatedAt: string
}

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

export function toPluginInstanceModel(entity: PluginInstanceEntity): PluginInstanceModel {
  return {
    pluginInstanceId: entity.pluginInstanceId,
    pluginId: entity.pluginId,
    pluginVersion: entity.pluginVersion ?? null,
    artifactDigest: entity.artifactDigest ?? null,
    instanceKey: entity.instanceKey,
    displayName: entity.displayName ?? null,
    status: entity.status,
    config: entity.configJson ?? {},
    secretKeys: Object.keys(entity.secretCipherJson ?? {}),
    auth: entity.authJson ?? null,
    lastError: entity.lastError ?? null,
    installedAt: iso(entity.installedAt),
    configuredAt: iso(entity.configuredAt),
    authorizedAt: iso(entity.authorizedAt),
    updatedAt: iso(entity.updatedAt) ?? new Date().toISOString()
  }
}
