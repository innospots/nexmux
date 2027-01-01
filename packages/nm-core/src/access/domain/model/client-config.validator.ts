import { BusinessError, ValidationError } from '@comlino/base'
import { AccessCodes } from '../../../shared/domain/status/nexmux.status.js'
import type {
  ClientConfig,
  ClientQuotaRule,
  ClientRateLimitRule,
  ClientRouteGrant
} from './client.model.js'

const QUOTA_METRICS = new Set(['TOTAL_TOKEN', 'REQUEST', 'INPUT_TOKEN', 'OUTPUT_TOKEN'])
const QUOTA_TYPES = new Set(['TOTAL', 'PERIOD'])
const QUOTA_MODES = new Set(['SOFT', 'HARD'])
const LIMIT_TYPES = new Set(['RPM', 'TPM', 'CONCURRENCY'])
const RULE_STATUSES = new Set(['ENABLED', 'DISABLED'])

export function validateRouteGrants(grants: ClientRouteGrant[]): void {
  if (!Array.isArray(grants)) {
    throw new ValidationError([{ field: 'routeGrants', code: 'INVALID', message: 'routeGrants must be an array' }])
  }
  for (const grant of grants) {
    if (!grant.routeId) throw accessConfigError('routeGrants.routeId is required')
    if (typeof grant.enabled !== 'boolean') throw accessConfigError('routeGrants.enabled must be boolean')
  }
}

export function validateQuotaRules(rules: ClientQuotaRule[]): void {
  if (!Array.isArray(rules)) throw accessConfigError('quotaRules must be an array')
  for (const rule of rules) {
    if (!rule.quotaRuleId) throw accessConfigError('quotaRuleId is required')
    if (!rule.name) throw accessConfigError('quota rule name is required')
    if (!RULE_STATUSES.has(rule.status)) throw accessConfigError('invalid quota rule status')
    if (!QUOTA_TYPES.has(rule.quotaType)) throw accessConfigError('invalid quotaType')
    if (!QUOTA_METRICS.has(rule.metric)) throw accessConfigError('invalid quota metric')
    if (!QUOTA_MODES.has(rule.mode)) throw accessConfigError('invalid quota mode')
    if (!Number.isFinite(rule.limitValue) || rule.limitValue <= 0) {
      throw accessConfigError('quota limitValue must be positive')
    }
    if (rule.quotaType === 'PERIOD' && !rule.cycle) {
      throw accessConfigError('period quota requires cycle')
    }
  }
}

export function validateRateLimitRules(rules: ClientRateLimitRule[]): void {
  if (!Array.isArray(rules)) throw accessConfigError('rateLimitRules must be an array')
  for (const rule of rules) {
    if (!rule.rateLimitRuleId) throw accessConfigError('rateLimitRuleId is required')
    if (!rule.name) throw accessConfigError('rate limit rule name is required')
    if (!RULE_STATUSES.has(rule.status)) throw accessConfigError('invalid rateLimit rule status')
    if (!LIMIT_TYPES.has(rule.limitType)) throw accessConfigError('invalid rateLimit limitType')
    if (!Number.isFinite(rule.limitValue) || rule.limitValue <= 0) {
      throw accessConfigError('rate limit limitValue must be positive')
    }
    if (rule.burst !== undefined && rule.burst !== null && rule.burst < rule.limitValue) {
      throw accessConfigError('burst must be >= limitValue when present')
    }
  }
}

export function normalizeConfig(input: Partial<ClientConfig> | null | undefined): ClientConfig {
  const config: ClientConfig = {
    routeGrants: input?.routeGrants ?? [],
    quotaRules: input?.quotaRules ?? [],
    rateLimitRules: input?.rateLimitRules ?? []
  }
  validateRouteGrants(config.routeGrants)
  validateQuotaRules(config.quotaRules)
  validateRateLimitRules(config.rateLimitRules)
  return { ...(input ?? {}), ...config }
}

function accessConfigError(reason: string): BusinessError {
  return new BusinessError(AccessCodes.INVALID_CONFIG, { reason })
}
