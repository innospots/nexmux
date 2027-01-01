import type { RouteEntity } from '../entity/route.entity.js'
import type { RouteVersionEntity } from '../entity/route-version.entity.js'

export interface RouteMember {
  providerModelId: string
  memberRole?: string
  weight?: number
  priority?: number
  order?: number
  status?: string
  sellPriceBookCode?: string | null
  override?: Record<string, unknown> | null
}

export interface RouteConfig {
  members: RouteMember[]
  pricing?: { sellPriceBookCode?: string | null } | null
  rules?: unknown[]
  [key: string]: unknown
}

export interface RouteModel {
  routeId: string
  code: string
  name: string
  alias: string
  remark: string | null
  type: string
  path: string | null
  protocol: string | null
  operation: string | null
  strategy: string | null
  status: string
  config: RouteConfig | null
  currentRouteVersionId: string | null
  publishedAt: string | null
  publishedBy: string | null
  hasUnpublishedChanges: boolean
  createdBy: string
  updatedBy: string
  createdAt: string
  updatedAt: string
}

export interface RouteVersionModel {
  routeVersionId: string
  routeId: string
  version: number
  status: string
  snapshot: Record<string, unknown>
  changeSummary: string | null
  basedOnVersion: number | null
  createdBy: string
  publishedAt: string | null
  createdAt: string
}

export function toRouteModel(entity: RouteEntity): RouteModel {
  return {
    routeId: entity.routeId,
    code: entity.code,
    name: entity.name,
    alias: entity.alias,
    remark: entity.remark ?? null,
    type: entity.type,
    path: entity.path ?? null,
    protocol: entity.protocol ?? null,
    operation: entity.operation ?? null,
    strategy: entity.strategy ?? null,
    status: entity.status,
    config: (entity.configJson as unknown as RouteConfig | null) ?? null,
    currentRouteVersionId: entity.currentRouteVersionId ?? null,
    publishedAt: entity.publishedAt ? new Date(entity.publishedAt).toISOString() : null,
    publishedBy: entity.publishedBy ?? null,
    hasUnpublishedChanges: entity.hasUnpublishedChanges,
    createdBy: entity.createdBy,
    updatedBy: entity.updatedBy,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString()
  }
}

export function toRouteVersionModel(entity: RouteVersionEntity): RouteVersionModel {
  return {
    routeVersionId: entity.routeVersionId,
    routeId: entity.routeId,
    version: entity.versionNo,
    status: entity.status,
    snapshot: entity.snapshotJson,
    changeSummary: entity.changeSummary ?? null,
    basedOnVersion: entity.basedOnVersion ?? null,
    createdBy: entity.createdBy,
    publishedAt: entity.publishedAt ? new Date(entity.publishedAt).toISOString() : null,
    createdAt: entity.createdAt.toISOString()
  }
}
