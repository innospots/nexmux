import type { PriceBookModel, PriceTier, PriceTimeRule } from '@nexmux/nm-core'

export interface PriceBookVo {
  priceBookId: string
  code: string
  name: string | null
  priceDomain: string
  purpose: string
  version: number
  status: string
  pricingUnit: 'CURRENCY' | 'CREDIT'
  currency: string
  effectiveAt: string | null
  tiers: PriceTier[]
  timeRules: PriceTimeRule[]
  note: string | null
  createdBy: string
  createdAt: string
  updatedAt: string
}

export interface PriceBookDetailVo {
  code: string
  priceDomain: string
  purpose: string
  active: PriceBookVo | null
  versions: PriceBookVo[]
}

export function toPriceBookVo(model: PriceBookModel): PriceBookVo {
  return { ...model }
}
