import { Decimal } from 'decimal.js'
import { calculatePrice, type PriceBookModel, type ProviderModelView, type RouteModel } from '@nexmux/nm-core'
import type { ConfigSnapshot } from '@nexmux/nm-core'
import type { Usage } from '../protocol/ir.js'

export interface BillingResult {
  priced: boolean
  currency: string
  cost: string | null
  billed: string | null
  standardCost: string | null
  margin: string | null
  costBook?: Record<string, unknown>
  sellBook?: Record<string, unknown>
  costDetail: Record<string, unknown>
}

function bookToModel(raw: unknown): PriceBookModel | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  return {
    priceBookId: String(row.priceBookId ?? ''),
    code: String(row.code ?? ''),
    name: (row.name as string | null | undefined) ?? null,
    priceDomain: String(row.priceDomain ?? 'MODEL_GATEWAY'),
    purpose: String(row.purpose ?? ''),
    version: Number(row.version ?? 1),
    status: 'ACTIVE',
    currency: String(row.currency ?? 'USD'),
    effectiveAt: (row.effectiveAt as string | null | undefined) ?? null,
    tiers: Array.isArray(row.tiers) ? (row.tiers as PriceBookModel['tiers']) : [],
    timeRules: Array.isArray(row.timeRules) ? (row.timeRules as PriceBookModel['timeRules']) : [],
    note: null,
    createdBy: 'system',
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString()
  }
}

/** Compute cost/bill evidence for one completed request from the snapshot price books. */
export function calculateBilling(input: {
  snapshot: ConfigSnapshot
  route: RouteModel | ResolvedRouteLike
  providerModelId: string
  usage: Usage
  at?: Date
}): BillingResult {
  const { snapshot, providerModelId, usage } = input
  const modelRaw = snapshot.providerModels[providerModelId] as Record<string, unknown> | undefined
  const costCode = typeof modelRaw?.costPriceBookCode === 'string' ? modelRaw.costPriceBookCode : null
  const costRate = new Decimal(modelRaw?.costRate !== null && modelRaw?.costRate !== undefined ? Number(modelRaw.costRate) : 1)
  const routeConfig = (input.route.config ?? {}) as Record<string, unknown>
  const pricing = (routeConfig.pricing ?? {}) as Record<string, unknown>
  const member = Array.isArray(routeConfig.members)
    ? (routeConfig.members as Array<Record<string, unknown>>).find((item) => item.providerModelId === providerModelId)
    : undefined
  const sellCodeOverride = member?.sellPriceBookCode
  const sellCode =
    typeof sellCodeOverride === 'string' && sellCodeOverride !== ''
      ? sellCodeOverride
      : typeof pricing.sellPriceBookCode === 'string'
        ? pricing.sellPriceBookCode
        : null
  const findBook = (code: string | null, purpose: 'COST' | 'SELL'): PriceBookModel | null => {
    if (!code) return null
    for (const raw of Object.values(snapshot.priceBooks)) {
      const row = raw as Record<string, unknown>
      if (row.code === code && row.purpose === purpose) return bookToModel(raw)
    }
    return null
  }
  const costBook = findBook(costCode, 'COST')
  const sellBook = findBook(sellCode, 'SELL')
  const at = input.at ?? new Date()
  const timezone = typeof snapshot.serviceSettings.timezone === 'string' ? snapshot.serviceSettings.timezone : 'UTC'
  const costCalc = costBook
    ? calculatePrice({
        tiers: costBook.tiers,
        timeRules: costBook.timeRules,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens ?? 0,
        cacheWriteTokens: usage.cacheWriteTokens ?? 0,
        at,
        timezone
      })
    : null
  const sellCalc = sellBook
    ? calculatePrice({
        tiers: sellBook.tiers,
        timeRules: sellBook.timeRules,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens ?? 0,
        cacheWriteTokens: usage.cacheWriteTokens ?? 0,
        at,
        timezone
      })
    : null
  if (!costBook || !sellBook || !costCalc || !sellCalc) {
    return {
      priced: false,
      currency: costBook?.currency ?? sellBook?.currency ?? 'USD',
      cost: null,
      billed: null,
      standardCost: null,
      margin: null,
      costDetail: {
        priceDomain: 'MODEL_GATEWAY',
        costPriceBookCode: costCode,
        sellPriceBookCode: sellCode,
        currency: costBook?.currency ?? sellBook?.currency ?? 'USD',
        pricingSnapshot: { costBook, sellBook },
        unpricedReason: !costBook ? 'cost_price_book_missing' : !sellBook ? 'sell_price_book_missing' : 'price_calculation_failed'
      }
    }
  }
  if (costBook.currency !== sellBook.currency) {
    return {
      priced: false,
      currency: costBook.currency,
      cost: null,
      billed: null,
      standardCost: null,
      margin: null,
      costDetail: { priceDomain: 'MODEL_GATEWAY', unpricedReason: 'currency_mismatch' }
    }
  }
  const standard = new Decimal(costCalc.amount)
  const cost = standard.mul(costRate).toDecimalPlaces(8, Decimal.ROUND_HALF_UP)
  const billed = new Decimal(sellCalc.amount)
  const margin = billed.minus(cost)
  const costBookMeta = {
    priceBookId: costBook.priceBookId,
    code: costBook.code,
    version: costBook.version,
    currency: costBook.currency,
    effectiveAt: costBook.effectiveAt,
    tiers: costBook.tiers,
    timeRules: costBook.timeRules
  }
  const sellBookMeta = {
    priceBookId: sellBook.priceBookId,
    code: sellBook.code,
    version: sellBook.version,
    currency: sellBook.currency,
    effectiveAt: sellBook.effectiveAt,
    tiers: sellBook.tiers,
    timeRules: sellBook.timeRules
  }
  const tierIndex = costCalc.tierIndex
  const tier = costBook.tiers[tierIndex] ?? null
  const costDetail: Record<string, unknown> = {
    priceDomain: 'MODEL_GATEWAY',
    costPriceBookCode: costBook.code,
    costPriceVersion: costBook.version,
    costRate: costRate.toString(),
    sellPriceBookCode: sellBook.code,
    sellPriceVersion: sellBook.version,
    effectiveAt: costBook.effectiveAt ?? at.toISOString(),
    tierIndex,
    tier,
    timeMultiplier: costCalc.timeMultiplier,
    standardCost: standard.toFixed(8),
    cost: cost.toFixed(8),
    billed: billed.toFixed(8),
    margin: margin.toFixed(8),
    inputCost: costCalc.breakdown.input,
    outputCost: costCalc.breakdown.output,
    cacheCost: new Decimal(costCalc.breakdown.cacheRead).plus(costCalc.breakdown.cacheWrite).toString(),
    currency: costBook.currency,
    formulaVersion: 'v1',
    pricingSnapshot: { costBook: costBookMeta, sellBook: sellBookMeta }
  }
  return {
    priced: true,
    currency: costBook.currency,
    cost: cost.toFixed(8),
    billed: billed.toFixed(8),
    standardCost: standard.toFixed(8),
    margin: margin.toFixed(8),
    costBook: costBookMeta,
    sellBook: sellBookMeta,
    costDetail
  }
}

interface ResolvedRouteLike {
  config?: Record<string, unknown> | null
}

export { Decimal }
export type { ProviderModelView }
