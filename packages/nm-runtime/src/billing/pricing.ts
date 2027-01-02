import { Decimal } from 'decimal.js'
import {
  calculateCreditCharge,
  calculatePrice,
  type PriceBookModel,
  type PriceBookPricingUnit,
  type ProviderModelView,
  type RouteModel
} from '@nexmux/nm-core'
import type { ConfigSnapshot } from '@nexmux/nm-core'
import type { Usage } from '../protocol/ir.js'

export type BillingUnit = PriceBookPricingUnit

export interface BillingResult {
  priced: boolean
  currency: string
  billingUnit: BillingUnit
  cost: string | null
  billed: string | null
  standardCost: string | null
  margin: string | null
  costBook?: Record<string, unknown>
  sellBook?: Record<string, unknown>
  costDetail: Record<string, unknown>
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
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
    pricingUnit: row.pricingUnit === 'CREDIT' ? 'CREDIT' : 'CURRENCY',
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

function positiveMultiplier(raw: unknown): Decimal {
  const numeric = Number(raw)
  return Number.isFinite(numeric) && numeric > 0 ? new Decimal(String(raw)) : new Decimal(1)
}

/**
 * Compute cost/bill evidence for one completed request from the snapshot price books.
 *
 * Pricing ownership:
 * - cost  : provider_model.costPriceBookCode (COST, currency) × costRate
 * - sell  : gateway billingPolicy.sellPriceBookCode
 *           > route member sellPriceBookCode
 *           > route pricing.sellPriceBookCode
 * - policy: client config billingPolicy { sellPriceBookCode, billingMultiplier }
 * - units : CURRENCY (currency / 1M tokens) or CREDIT (tokens per 1 credit)
 */
export function calculateBilling(input: {
  snapshot: ConfigSnapshot
  route: RouteModel | ResolvedRouteLike
  providerModelId: string
  usage: Usage
  at?: Date
  clientId?: string
}): BillingResult {
  const { snapshot, providerModelId, usage } = input
  const modelRaw = snapshot.providerModels[providerModelId] as Record<string, unknown> | undefined
  const costCode = typeof modelRaw?.costPriceBookCode === 'string' ? modelRaw.costPriceBookCode : null
  const costRate = new Decimal(modelRaw?.costRate !== null && modelRaw?.costRate !== undefined ? Number(modelRaw.costRate) : 1)
  const routeConfig = (input.route.config ?? {}) as Record<string, unknown>
  const pricing = asRecord(routeConfig.pricing)
  const member = Array.isArray(routeConfig.members)
    ? (routeConfig.members as Array<Record<string, unknown>>).find((item) => item.providerModelId === providerModelId)
    : undefined
  const clientRaw =
    input.clientId !== undefined && input.clientId !== ''
      ? (snapshot.clients[input.clientId] as Record<string, unknown> | undefined)
      : undefined
  const clientPolicy = asRecord(asRecord(clientRaw?.config).billingPolicy)
  const gatewaySellCode =
    typeof clientPolicy.sellPriceBookCode === 'string' && clientPolicy.sellPriceBookCode.trim() !== ''
      ? clientPolicy.sellPriceBookCode.trim()
      : null
  const billingMultiplier = positiveMultiplier(clientPolicy.billingMultiplier)
  const memberSellCode = member?.sellPriceBookCode
  const sellCode =
    gatewaySellCode ??
    (typeof memberSellCode === 'string' && memberSellCode !== ''
      ? memberSellCode
      : typeof pricing.sellPriceBookCode === 'string'
        ? pricing.sellPriceBookCode
        : null)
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
  const billingUnit: BillingUnit = sellBook?.pricingUnit === 'CREDIT' ? 'CREDIT' : 'CURRENCY'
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
  const sellCalc =
    sellBook && sellBook.pricingUnit === 'CURRENCY'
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
  const creditCalc =
    sellBook && sellBook.pricingUnit === 'CREDIT'
      ? calculateCreditCharge({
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
  const policyMeta = {
    clientId: input.clientId ?? null,
    sellPriceBookCode: sellCode,
    sellPriceBookSource:
      gatewaySellCode !== null ? 'GATEWAY_POLICY' : memberSellCode ? 'ROUTE_MEMBER' : pricing.sellPriceBookCode ? 'ROUTE' : null,
    billingMultiplier: billingMultiplier.toString(),
    billingUnit
  }
  if (!costBook || !sellBook || !costCalc || (sellBook.pricingUnit === 'CURRENCY' ? !sellCalc : !creditCalc)) {
    return {
      priced: false,
      currency: costBook?.currency ?? sellBook?.currency ?? 'USD',
      billingUnit,
      cost: null,
      billed: null,
      standardCost: null,
      margin: null,
      costDetail: {
        priceDomain: 'MODEL_GATEWAY',
        costPriceBookCode: costCode,
        currency: costBook?.currency ?? sellBook?.currency ?? 'USD',
        pricingUnit: billingUnit,
        ...policyMeta,
        pricingSnapshot: { costBook, sellBook },
        unpricedReason: !costBook
          ? 'cost_price_book_missing'
          : !sellBook
            ? 'sell_price_book_missing'
            : 'price_calculation_failed'
      }
    }
  }
  if (billingUnit === 'CURRENCY' && costBook.currency !== sellBook.currency) {
    return {
      priced: false,
      currency: costBook.currency,
      billingUnit,
      cost: null,
      billed: null,
      standardCost: null,
      margin: null,
      costDetail: {
        priceDomain: 'MODEL_GATEWAY',
        currency: costBook.currency,
        pricingUnit: billingUnit,
        ...policyMeta,
        unpricedReason: 'currency_mismatch'
      }
    }
  }
  const standard = new Decimal(costCalc.amount)
  const cost = standard.mul(costRate).toDecimalPlaces(8, Decimal.ROUND_HALF_UP)
  const costBookMeta = {
    priceBookId: costBook.priceBookId,
    code: costBook.code,
    version: costBook.version,
    purpose: costBook.purpose,
    pricingUnit: costBook.pricingUnit,
    currency: costBook.currency,
    effectiveAt: costBook.effectiveAt,
    tiers: costBook.tiers,
    timeRules: costBook.timeRules
  }
  const sellBookMeta = {
    priceBookId: sellBook.priceBookId,
    code: sellBook.code,
    version: sellBook.version,
    purpose: sellBook.purpose,
    pricingUnit: sellBook.pricingUnit,
    currency: sellBook.currency,
    effectiveAt: sellBook.effectiveAt,
    tiers: sellBook.tiers,
    timeRules: sellBook.timeRules
  }
  if (billingUnit === 'CREDIT' && creditCalc !== null) {
    const billed = new Decimal(creditCalc.credits).mul(billingMultiplier).toDecimalPlaces(8, Decimal.ROUND_HALF_UP)
    const tier = sellBook.tiers[creditCalc.tierIndex] ?? null
    const costDetail: Record<string, unknown> = {
      priceDomain: 'MODEL_GATEWAY',
      pricingUnit: 'CREDIT',
      billingUnit: 'CREDIT',
      billingMultiplier: billingMultiplier.toString(),
      costPriceBookCode: costBook.code,
      costPriceVersion: costBook.version,
      costRate: costRate.toString(),
      sellPriceBookCode: sellBook.code,
      sellPriceVersion: sellBook.version,
      sellPriceBookSource: gatewaySellCode !== null ? 'GATEWAY_POLICY' : memberSellCode ? 'ROUTE_MEMBER' : 'ROUTE',
      effectiveAt: sellBook.effectiveAt ?? at.toISOString(),
      tierIndex: creditCalc.tierIndex,
      tier,
      tokensPerCredit: creditCalc.tokensPerCredit,
      timeMultiplier: creditCalc.timeMultiplier,
      standardCost: standard.toFixed(8),
      cost: cost.toFixed(8),
      billed: billed.toFixed(8),
      billedCredits: billed.toFixed(8),
      margin: null,
      inputCredits: creditCalc.breakdown.input,
      outputCredits: creditCalc.breakdown.output,
      cacheReadCredits: creditCalc.breakdown.cacheRead,
      cacheWriteCredits: creditCalc.breakdown.cacheWrite,
      inputCost: costCalc.breakdown.input,
      outputCost: costCalc.breakdown.output,
      cacheCost: new Decimal(costCalc.breakdown.cacheRead).plus(costCalc.breakdown.cacheWrite).toString(),
      currency: costBook.currency,
      formulaVersion: 'v2-credit',
      pricingSnapshot: { costBook: costBookMeta, sellBook: sellBookMeta }
    }
    return {
      priced: true,
      currency: costBook.currency,
      billingUnit: 'CREDIT',
      cost: cost.toFixed(8),
      billed: billed.toFixed(8),
      standardCost: standard.toFixed(8),
      margin: null,
      costBook: costBookMeta,
      sellBook: sellBookMeta,
      costDetail
    }
  }
  const sellAmount = new Decimal(sellCalc!.amount)
  const billed = sellAmount.mul(billingMultiplier).toDecimalPlaces(8, Decimal.ROUND_HALF_UP)
  const margin = billed.minus(cost)
  const tierIndex = costCalc.tierIndex
  const tier = costBook.tiers[tierIndex] ?? null
  const costDetail: Record<string, unknown> = {
    priceDomain: 'MODEL_GATEWAY',
    pricingUnit: 'CURRENCY',
    billingUnit: 'CURRENCY',
    billingMultiplier: billingMultiplier.toString(),
    costPriceBookCode: costBook.code,
    costPriceVersion: costBook.version,
    costRate: costRate.toString(),
    sellPriceBookCode: sellBook.code,
    sellPriceVersion: sellBook.version,
    sellPriceBookSource: gatewaySellCode !== null ? 'GATEWAY_POLICY' : memberSellCode ? 'ROUTE_MEMBER' : 'ROUTE',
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
    formulaVersion: 'v2',
    pricingSnapshot: { costBook: costBookMeta, sellBook: sellBookMeta }
  }
  return {
    priced: true,
    currency: costBook.currency,
    billingUnit: 'CURRENCY',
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
