import type { AlertRuleEntity } from '../entity/alert-rule.entity.js'
import type { AlertEventEntity } from '../entity/alert-event.entity.js'

export interface AlertRuleModel {
  alertRuleId: string
  name: string
  metric: string
  operator: string
  threshold: string
  windowSeconds: number
  dimension: Record<string, unknown> | null
  severity: string
  enabled: boolean
  notifyChannels: Record<string, unknown>[] | null
  createdBy: string
  updatedBy: string
  createdAt: string
  updatedAt: string
}

export interface AlertEventModel {
  alertEventId: string
  alertRuleId: string
  fingerprint: string
  status: string
  value: string
  threshold: string
  dimension: Record<string, unknown> | null
  startedAt: string
  resolvedAt: string | null
  lastEvaluatedAt: string | null
  summary: string | null
  notifyState: Record<string, unknown> | null
}

export function toAlertRuleModel(entity: AlertRuleEntity): AlertRuleModel {
  return {
    alertRuleId: entity.alertRuleId,
    name: entity.name,
    metric: entity.metric,
    operator: entity.operator,
    threshold: entity.threshold,
    windowSeconds: entity.windowSeconds,
    dimension: entity.dimensionJson ?? null,
    severity: entity.severity,
    enabled: entity.enabled,
    notifyChannels: entity.notifyChannelsJson ?? null,
    createdBy: entity.createdBy,
    updatedBy: entity.updatedBy,
    createdAt: new Date(entity.createdAt).toISOString(),
    updatedAt: new Date(entity.updatedAt).toISOString()
  }
}

export function toAlertEventModel(entity: AlertEventEntity): AlertEventModel {
  return {
    alertEventId: entity.alertEventId,
    alertRuleId: entity.alertRuleId,
    fingerprint: entity.fingerprint,
    status: entity.status,
    value: entity.value,
    threshold: entity.threshold,
    dimension: entity.dimensionJson ?? null,
    startedAt: new Date(entity.startedAt).toISOString(),
    resolvedAt: entity.resolvedAt ? new Date(entity.resolvedAt).toISOString() : null,
    lastEvaluatedAt: entity.lastEvaluatedAt ? new Date(entity.lastEvaluatedAt).toISOString() : null,
    summary: entity.summary ?? null,
    notifyState: entity.notifyStateJson ?? null
  }
}
