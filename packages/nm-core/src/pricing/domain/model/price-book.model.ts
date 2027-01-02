import type { PriceBookEntity } from '../entity/price-book.entity.js'

export type PriceBookPricingUnit = 'CURRENCY' | 'CREDIT'

export interface PriceTier {
  upto: number | null
  input: string
  output: string
  cacheRead: string | null
  cacheWrite: string | null
}

export interface PriceTimeRule {
  days: string[]
  start: string
  end: string
  multiplier: string
}

export interface PriceBookModel {
  priceBookId: string
  code: string
  name: string | null
  priceDomain: string
  purpose: string
  version: number
  status: string
  pricingUnit: PriceBookPricingUnit
  currency: string
  effectiveAt: string | null
  tiers: PriceTier[]
  timeRules: PriceTimeRule[]
  note: string | null
  createdBy: string
  createdAt: string
  updatedAt: string
}

export function toPriceBookModel(entity: PriceBookEntity): PriceBookModel {
  return {
    priceBookId: entity.priceBookId,
    code: entity.code,
    name: entity.name ?? null,
    priceDomain: entity.priceDomain,
    purpose: entity.purpose,
    version: entity.versionNo,
    status: entity.status,
    pricingUnit: entity.pricingUnit === 'CREDIT' ? 'CREDIT' : 'CURRENCY',
    currency: entity.currency,
    effectiveAt: entity.effectiveAt ? new Date(entity.effectiveAt).toISOString() : null,
    tiers: (entity.tiersJson ?? []) as unknown as PriceTier[],
    timeRules: (entity.timeRulesJson ?? []) as unknown as PriceTimeRule[],
    note: entity.note ?? null,
    createdBy: entity.createdBy,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString()
  }
}
