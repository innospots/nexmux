import { BusinessError, NotFoundError } from '@comlino/base'
import { PricingCodes } from '@nexmux/nm-core'
import type { ConsoleRuntime, ConsoleServices } from '../../runtime/console-runtime.js'
import { asRecord, requireString, str } from '../../shared/query.js'
import type { PriceBookDetailVo, PriceBookVo } from '../domain/vo/price-book.vo.js'
import { toPriceBookVo } from '../domain/vo/price-book.vo.js'
import { parseEffectiveAt, parseTiers, parseTimeRules } from './price-book-input.js'

/** Price book query and lifecycle use cases backed by the core PricingService. */
export class PricingViewService {
  constructor(
    private readonly runtime: ConsoleRuntime,
    private readonly services: ConsoleServices
  ) {}

  async list(query: Record<string, unknown>): Promise<{ items: PriceBookVo[]; total: number }> {
    const models = await this.services.pricing.list({
      ...(query.priceDomain !== undefined ? { priceDomain: str(query.priceDomain) } : {}),
      ...(query.purpose !== undefined ? { purpose: str(query.purpose) } : {}),
      ...(query.status !== undefined ? { status: str(query.status) } : {}),
      ...(query.keyword !== undefined ? { keyword: str(query.keyword) } : {})
    })
    return { items: models.map(toPriceBookVo), total: models.length }
  }

  async detail(code: string): Promise<PriceBookDetailVo> {
    const versions = await this.services.pricing.getByCode(code)
    const active = versions.find((item) => item.status === 'ACTIVE') ?? null
    const first = versions[0]
    if (first === undefined) throw new NotFoundError(PricingCodes.NOT_FOUND, { code })
    return {
      code,
      priceDomain: first.priceDomain,
      purpose: first.purpose,
      active: active ? toPriceBookVo(active) : null,
      versions: versions.map(toPriceBookVo)
    }
  }

  async create(rawBody: unknown): Promise<PriceBookVo> {
    const body = asRecord(rawBody)
    const created = await this.services.pricing.create({
      code: requireString(body, 'code'),
      name: body.name !== undefined ? str(body.name) : null,
      purpose: requireString(body, 'purpose'),
      ...(body.pricingUnit !== undefined ? { pricingUnit: str(body.pricingUnit) } : {}),
      ...(body.priceDomain !== undefined ? { priceDomain: str(body.priceDomain) } : {}),
      ...(body.currency !== undefined ? { currency: str(body.currency) } : {}),
      effectiveAt: parseEffectiveAt(body.effectiveAt),
      tiers: parseTiers(body.tiers),
      timeRules: parseTimeRules(body.timeRules),
      note: body.note !== undefined ? str(body.note) : null
    })
    this.runtime.invalidateSnapshot()
    return toPriceBookVo(created)
  }

  async createVersion(code: string, rawBody: unknown): Promise<PriceBookVo> {
    const body = asRecord(rawBody)
    const created = await this.services.pricing.createVersion(code, {
      ...(body.name !== undefined ? { name: str(body.name) } : {}),
      ...(body.pricingUnit !== undefined ? { pricingUnit: str(body.pricingUnit) } : {}),
      ...(body.currency !== undefined ? { currency: str(body.currency) } : {}),
      effectiveAt: parseEffectiveAt(body.effectiveAt),
      tiers: parseTiers(body.tiers),
      timeRules: parseTimeRules(body.timeRules),
      ...(body.note !== undefined ? { note: str(body.note) } : {})
    })
    this.runtime.invalidateSnapshot()
    return toPriceBookVo(created)
  }

  async activate(code: string, version: number): Promise<PriceBookVo> {
    const updated = await this.services.pricing.activate(code, version)
    this.runtime.invalidateSnapshot()
    return toPriceBookVo(updated)
  }

  async archive(code: string, version: number): Promise<PriceBookVo> {
    const updated = await this.services.pricing.archive(code, version)
    this.runtime.invalidateSnapshot()
    return toPriceBookVo(updated)
  }
}

export function priceBookVersion(value: unknown): number {
  const version = Number(value)
  if (!Number.isInteger(version) || version < 1) {
    throw new BusinessError(PricingCodes.NOT_FOUND, { version: value })
  }
  return version
}
