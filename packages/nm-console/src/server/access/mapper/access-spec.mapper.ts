import type { ClientQuotaRule, ClientRateLimitRule } from '@nexmux/nm-core'
import { asRecord, splitList } from '../../shared/query.js'
import type { QuotaRowVo, RateLimitRowVo } from '../domain/vo/access.vo.js'

const QUOTA_TYPE_LABELS: Record<string, string> = { lifetime: '总额度', cyclic: '循环配额' }
const QUOTA_METRIC_LABELS: Record<string, string> = {
  TOTAL_TOKEN: '总 Token',
  INPUT_TOKEN: '输入 Token',
  OUTPUT_TOKEN: '输出 Token',
  REQUEST: '请求数'
}
const QUOTA_MODE_LABELS: Record<string, string> = { soft: '软限制', hard: '硬限制' }
const RATE_LIMIT_TYPE_LABELS: Record<string, string> = { RPM: 'RPM', TPM: 'TPM', CONCURRENT: '并发数', CONCURRENCY: '并发数' }
const CYCLE_UNIT_LABELS: Record<string, string> = {
  minute: '每分钟',
  hour: '每小时',
  day: '每天',
  week: '每周',
  month: '每月'
}

function thousands(value: number): string {
  return Math.round(value).toLocaleString('en-US')
}

export function cycleLabelOf(unit: string | null, value: number | null): string | null {
  if (unit === null) return null
  if (unit === 'day') return value === 1 ? '每天' : `每 ${value} 天`
  if (unit === 'month') return value === 1 ? '每月' : `每 ${value} 个月`
  if (unit === 'week') return value === 1 ? '每周' : `每 ${value} 周`
  if (unit === 'hour') return value === 1 ? '每小时' : `每 ${value} 小时`
  if (unit === 'minute') return value === 1 ? '每分钟' : `每 ${value} 分钟`
  return CYCLE_UNIT_LABELS[unit] ?? unit
}

function parseJsonArray(spec: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(spec)) {
    return spec.map((item) => (item !== null && typeof item === 'object' ? (item as Record<string, unknown>) : {}))
  }
  if (typeof spec === 'string' && spec.trim() !== '') {
    try {
      const parsed = JSON.parse(spec) as unknown
      if (Array.isArray(parsed)) {
        return parsed.map((item) => (item !== null && typeof item === 'object' ? (item as Record<string, unknown>) : {}))
      }
    } catch {
      return []
    }
  }
  return []
}

/** Convert the legacy quotaSpec JSON into canonical ClientQuotaRule[]. */
export function quotaRulesFromSpec(spec: unknown, previous: ClientQuotaRule[] = []): ClientQuotaRule[] {
  return parseJsonArray(spec).flatMap((raw, index) => {
    const name = typeof raw.name === 'string' ? raw.name : ''
    if (name === '') return []
    const cyclic = raw.quotaType === 'cyclic' || raw.quotaType === 'PERIOD'
    const metric = typeof raw.metric === 'string' ? raw.metric : 'TOTAL_TOKEN'
    const mode = raw.mode === 'hard' || raw.mode === 'HARD' ? 'HARD' : 'SOFT'
    const limitValue = typeof raw.limit === 'number' ? raw.limit : Number(raw.limit ?? 0) || 0
    const cycle = cyclic ? (typeof raw.cycleUnit === 'string' ? raw.cycleUnit : 'day') : null
    const cycleValue = cyclic ? (Number(raw.cycleValue ?? 1) || 1) : 1
    const status = raw.status === 'disabled' || raw.status === 'DISABLED' ? 'DISABLED' : 'ENABLED'
    const prev = previous.find((rule) => rule.name === name)
    return [
      {
        quotaRuleId: prev?.quotaRuleId ?? `qr_${index + 1}`,
        name,
        status,
        quotaType: cyclic ? 'PERIOD' : 'TOTAL',
        metric,
        limitValue,
        ...(cyclic ? { cycle, cycleConfig: { value: cycleValue } } : {}),
        mode
      }
    ]
  })
}

/** Convert the legacy rateLimitSpec JSON into canonical ClientRateLimitRule[]. */
export function rateLimitRulesFromSpec(spec: unknown, previous: ClientRateLimitRule[] = []): ClientRateLimitRule[] {
  return parseJsonArray(spec).flatMap((raw, index) => {
    const name = typeof raw.name === 'string' ? raw.name : ''
    if (name === '') return []
    const rawType = typeof raw.limitType === 'string' ? raw.limitType : 'RPM'
    const limitType: 'RPM' | 'TPM' | 'CONCURRENCY' = rawType === 'CONCURRENT' || rawType === 'CONCURRENCY' ? 'CONCURRENCY' : rawType === 'TPM' ? 'TPM' : 'RPM'
    const limitValue = typeof raw.limit === 'number' ? raw.limit : Number(raw.limit ?? 0) || 0
    const burstRaw = raw.burst
    const burst =
      limitType === 'CONCURRENCY' || burstRaw === null || burstRaw === undefined || burstRaw === ''
        ? null
        : Number(burstRaw)
    const scopeAll = raw.scopeAll !== false && raw.scope !== 'routes'
    const scopeRoutes = Array.isArray(raw.scopeRoutes) ? raw.scopeRoutes.map(String) : splitList(raw.scopeRoutes)
    const status = raw.status === 'disabled' || raw.status === 'DISABLED' ? 'DISABLED' : 'ENABLED'
    const prev = previous.find((rule) => rule.name === name)
    return [
      {
        rateLimitRuleId: prev?.rateLimitRuleId ?? `rl_${index + 1}`,
        name,
        status,
        limitType,
        limitValue,
        ...(burst !== null && Number.isFinite(burst) ? { burst } : {}),
        scope: scopeAll ? 'CLIENT' : 'ROUTE',
        ...(scopeAll ? {} : { routeIds: scopeRoutes })
      }
    ]
  })
}

export function quotaRowsOf(rules: ClientQuotaRule[]): QuotaRowVo[] {
  return rules.map((rule) => {
    const cyclic = rule.quotaType === 'PERIOD'
    const unit = cyclic ? (rule.cycle ?? 'day') : null
    const cycleValue = cyclic ? Number(asRecord(rule.cycleConfig).value ?? 1) || 1 : null
    return {
      name: rule.name,
      quotaType: cyclic ? 'cyclic' : 'lifetime',
      quotaTypeLabel: QUOTA_TYPE_LABELS[cyclic ? 'cyclic' : 'lifetime'],
      metric: rule.metric,
      metricLabel: QUOTA_METRIC_LABELS[rule.metric] ?? rule.metric,
      limit: rule.limitValue,
      limitText: thousands(rule.limitValue),
      mode: rule.mode === 'HARD' ? 'hard' : 'soft',
      modeLabel: QUOTA_MODE_LABELS[rule.mode === 'HARD' ? 'hard' : 'soft'],
      cycleUnit: unit,
      cycleValue,
      cycleLabel: cycleLabelOf(unit, cycleValue),
      status: rule.status === 'DISABLED' ? 'disabled' : 'enabled',
      usageUsed: null,
      usagePercent: null,
      nextResetAt: null
    }
  })
}

export function rateLimitRowsOf(rules: ClientRateLimitRule[]): RateLimitRowVo[] {
  return rules.map((rule) => {
    const legacyType = rule.limitType === 'CONCURRENCY' ? 'CONCURRENT' : rule.limitType
    const scopeAll = (rule.scope ?? 'CLIENT') !== 'ROUTE'
    const scopeRoutes = Array.isArray(rule.routeIds) ? rule.routeIds : []
    return {
      name: rule.name,
      limitType: legacyType,
      limitTypeLabel: RATE_LIMIT_TYPE_LABELS[legacyType] ?? legacyType,
      limit: rule.limitValue,
      limitText: thousands(rule.limitValue),
      burst: rule.burst ?? null,
      scopeAll,
      scopeRoutes: scopeAll ? [] : scopeRoutes,
      scopeLabel: scopeAll ? '全部授权路由' : `${scopeRoutes.length} 条路由`,
      status: rule.status === 'DISABLED' ? 'disabled' : 'enabled'
    }
  })
}

export function quotaSpecOf(rows: QuotaRowVo[]): string {
  return JSON.stringify(
    rows.map((quota) => ({
      name: quota.name,
      quotaType: quota.quotaType,
      metric: quota.metric,
      limit: quota.limit,
      mode: quota.mode,
      ...(quota.quotaType === 'cyclic' ? { cycleUnit: quota.cycleUnit, cycleValue: quota.cycleValue } : {}),
      status: quota.status
    }))
  )
}

export function rateLimitSpecOf(rows: RateLimitRowVo[]): string {
  return JSON.stringify(
    rows.map((rule) => ({
      name: rule.name,
      limitType: rule.limitType,
      limit: rule.limit,
      ...(rule.burst !== null ? { burst: rule.burst } : {}),
      scopeAll: rule.scopeAll,
      scopeRoutes: rule.scopeRoutes,
      status: rule.status
    }))
  )
}

export function quotaSummaryOf(rows: QuotaRowVo[]): string {
  if (rows.length === 0) return '不限'
  return rows.map((quota) => (quota.quotaType === 'cyclic' ? quota.cycleLabel ?? '循环' : '总')).join(' · ')
}

export function rateLimitSummaryOf(rows: RateLimitRowVo[]): string {
  if (rows.length === 0) return '不限'
  const first = rows[0]!
  return first.limitType === 'CONCURRENT' ? `${first.limitText} 并发` : `${first.limitText} ${first.limitType}`
}
