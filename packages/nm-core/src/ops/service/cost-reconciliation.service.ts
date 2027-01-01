import { Decimal } from 'decimal.js'
import type { DatabaseService } from '@comlino/core/database'
import { calculatePrice } from '../../pricing/service/pricing-calculator.js'
import type { PriceTier, PriceTimeRule } from '../../pricing/domain/model/price-book.model.js'
import type { RequestLogModel } from '../domain/model/request-log.model.js'
import { RequestLogService } from './request-log.service.js'

export interface CostReconciliationMismatch {
  requestId: string
  expectedCost: string | null
  actualCost: string | null
  expectedBilled: string | null
  actualBilled: string | null
}

export interface CostReconciliationResult {
  checked: number
  unpriced: number
  mismatches: number
  items: CostReconciliationMismatch[]
  totalCost: string
  totalBilled: string
  from: string | null
  to: string | null
}

interface BookSnapshot {
  tiers?: PriceTier[]
  timeRules?: PriceTimeRule[]
  currency?: string
}

function fixed(value: Decimal | string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  return new Decimal(value).toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toFixed(8)
}

function recompute(log: RequestLogModel): { cost: string | null; billed: string | null } {
  const detail = log.costDetail ?? {}
  const snapshot = (detail.pricingSnapshot ?? {}) as Record<string, unknown>
  const costBook = snapshot.costBook as BookSnapshot | undefined
  const sellBook = snapshot.sellBook as BookSnapshot | undefined
  if (!costBook || !sellBook || !Array.isArray(costBook.tiers) || !Array.isArray(sellBook.tiers)) {
    return { cost: null, billed: null }
  }
  const usage = log.usage ?? {}
  const inputTokens = Number(usage.inputTokens ?? log.inputTokens ?? 0)
  const outputTokens = Number(usage.outputTokens ?? log.outputTokens ?? 0)
  const cacheReadTokens = Number(usage.cacheReadTokens ?? 0)
  const cacheWriteTokens = Number(usage.cacheWriteTokens ?? 0)
  const at = new Date(log.requestedAt)
  const costCalc = calculatePrice({
    tiers: costBook.tiers,
    timeRules: costBook.timeRules ?? [],
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    at,
    timezone: 'UTC'
  })
  const sellCalc = calculatePrice({
    tiers: sellBook.tiers,
    timeRules: sellBook.timeRules ?? [],
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    at,
    timezone: 'UTC'
  })
  if (!costCalc || !sellCalc) return { cost: null, billed: null }
  const costRate = detail.costRate !== undefined && detail.costRate !== null ? new Decimal(String(detail.costRate)) : new Decimal(1)
  return {
    cost: fixed(new Decimal(costCalc.amount).mul(costRate)),
    billed: fixed(sellCalc.amount)
  }
}

/** Verify stored request costs against their frozen pricing snapshots. */
export class CostReconciliationService {
  private readonly logs: RequestLogService

  constructor(db: DatabaseService) {
    this.logs = new RequestLogService(db)
  }

  async run(options: { from?: Date; to?: Date } = {}): Promise<CostReconciliationResult> {
    const logs = await this.logs.listAll({
      ...(options.from !== undefined ? { from: options.from } : {}),
      ...(options.to !== undefined ? { to: options.to } : {})
    })
    let checked = 0
    let unpriced = 0
    let totalCost = new Decimal(0)
    let totalBilled = new Decimal(0)
    const items: CostReconciliationMismatch[] = []
    for (const log of logs) {
      if (!log.priced) {
        unpriced += 1
        continue
      }
      checked += 1
      if (log.cost) totalCost = totalCost.plus(log.cost)
      if (log.billed) totalBilled = totalBilled.plus(log.billed)
      const expected = recompute(log)
      const actualCost = fixed(log.cost)
      const actualBilled = fixed(log.billed)
      if (expected.cost !== actualCost || expected.billed !== actualBilled) {
        items.push({
          requestId: log.requestId,
          expectedCost: expected.cost,
          actualCost,
          expectedBilled: expected.billed,
          actualBilled
        })
      }
    }
    return {
      checked,
      unpriced,
      mismatches: items.length,
      items: items.slice(0, 200),
      totalCost: totalCost.toFixed(8),
      totalBilled: totalBilled.toFixed(8),
      from: options.from?.toISOString() ?? null,
      to: options.to?.toISOString() ?? null
    }
  }
}
