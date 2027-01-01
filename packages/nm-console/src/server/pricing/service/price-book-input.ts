import { ValidationError } from '@comlino/base'
import type { PriceTier, PriceTimeRule } from '@nexmux/nm-core'
import { asRecord } from '../../shared/query.js'

function toAmount(value: unknown, field: string): string | null {
  if (value === null || value === undefined || value === '') return null
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric < 0) {
    throw new ValidationError([{ field, code: 'INVALID', message: `${field} must be a non-negative number` }])
  }
  return String(value)
}

export function parseTiers(raw: unknown): PriceTier[] {
  if (!Array.isArray(raw)) {
    throw new ValidationError([{ field: 'tiers', code: 'REQUIRED', message: 'tiers must be a non-empty array' }])
  }
  return raw.map((entry, index) => {
    const row = asRecord(entry)
    const upto = row.upto === null || row.upto === undefined || row.upto === '' ? null : Number(row.upto)
    return {
      upto,
      input: toAmount(row.input, `tiers[${index}].input`) ?? '0',
      output: toAmount(row.output, `tiers[${index}].output`) ?? '0',
      cacheRead: toAmount(row.cacheRead, `tiers[${index}].cacheRead`),
      cacheWrite: toAmount(row.cacheWrite, `tiers[${index}].cacheWrite`)
    }
  })
}

export function parseTimeRules(raw: unknown): PriceTimeRule[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) {
    throw new ValidationError([{ field: 'timeRules', code: 'INVALID', message: 'timeRules must be an array' }])
  }
  return raw.map((entry, index) => {
    const row = asRecord(entry)
    return {
      days: Array.isArray(row.days) ? row.days.map(String) : [],
      start: typeof row.start === 'string' ? row.start : '',
      end: typeof row.end === 'string' ? row.end : '',
      multiplier: toAmount(row.multiplier, `timeRules[${index}].multiplier`) ?? '1'
    }
  })
}

export function parseEffectiveAt(raw: unknown): Date | null {
  if (raw === undefined || raw === null || raw === '') return null
  const date = new Date(String(raw))
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError([{ field: 'effectiveAt', code: 'INVALID', message: 'invalid effectiveAt' }])
  }
  return date
}
