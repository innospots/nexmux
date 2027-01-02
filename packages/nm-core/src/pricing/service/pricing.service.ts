import { BusinessError, NotFoundError, ValidationError } from '@comlino/base'
import type { DatabaseService } from '@comlino/core/database'
import { PricingCodes } from '../../shared/domain/status/nexmux.status.js'
import { PriceBookEntity } from '../domain/entity/price-book.entity.js'
import {
  toPriceBookModel,
  type PriceBookModel,
  type PriceBookPricingUnit,
  type PriceTier,
  type PriceTimeRule
} from '../domain/model/price-book.model.js'
import { PriceBookRepository } from '../repository/price-book.repository.js'

export const PRICE_DOMAIN_MODEL_GATEWAY = 'MODEL_GATEWAY'
const PURPOSES = new Set(['COST', 'SELL'])
const DOMAINS = new Set(['MODEL_GATEWAY', 'TOOL_INVOKE', 'PLUGIN_SERVICE'])

export interface CreatePriceBookInput {
  code: string
  name?: string | null
  priceDomain?: string
  purpose: string
  pricingUnit?: string
  currency?: string
  effectiveAt?: Date | null
  tiers: PriceTier[]
  timeRules?: PriceTimeRule[]
  note?: string | null
}

export interface CreatePriceVersionInput {
  name?: string | null
  pricingUnit?: string
  currency?: string
  effectiveAt?: Date | null
  tiers: PriceTier[]
  timeRules?: PriceTimeRule[]
  note?: string | null
  priceDomain?: string
  purpose?: string
}

export interface PriceBookListQuery {
  priceDomain?: string
  purpose?: string
  status?: string
  keyword?: string
}

/** Price book lifecycle: create version, activate, archive and resolve ACTIVE. */
export class PricingService {
  private readonly repo: PriceBookRepository

  constructor(db: DatabaseService, actorId = 'system') {
    this.repo = new PriceBookRepository(db, actorId)
  }

  async list(query: PriceBookListQuery = {}): Promise<PriceBookModel[]> {
    const domain = query.priceDomain ?? PRICE_DOMAIN_MODEL_GATEWAY
    this.assertDomain(domain)
    const rows = query.purpose
      ? await this.repo.findByDomainPurpose(domain, this.assertPurpose(query.purpose))
      : (await this.repo.findAll()).filter((row) => row.priceDomain === domain)
    return rows
      .filter((row) => (query.status ? row.status === query.status : true))
      .filter((row) => {
        if (!query.keyword) return true
        const keyword = query.keyword.toLowerCase()
        return row.code.toLowerCase().includes(keyword) || (row.name ?? '').toLowerCase().includes(keyword)
      })
      .map(toPriceBookModel)
  }

  async getByCode(code: string): Promise<PriceBookModel[]> {
    const rows = await this.repo.findByCode(code)
    if (rows.length === 0) throw new NotFoundError(PricingCodes.NOT_FOUND, { code })
    return rows.map(toPriceBookModel)
  }

  async create(input: CreatePriceBookInput): Promise<PriceBookModel> {
    const domain = this.assertDomain(input.priceDomain ?? PRICE_DOMAIN_MODEL_GATEWAY)
    const purpose = this.assertPurpose(input.purpose)
    this.assertCode(input.code)
    const existing = await this.repo.findByCode(input.code)
    if (existing.length > 0) throw new BusinessError(PricingCodes.CODE_EXISTS, { code: input.code })
    const pricingUnit = this.pricingUnit(input.pricingUnit, purpose)
    const tiers = this.validateTiers(input.tiers, pricingUnit)
    const timeRules = this.validateTimeRules(input.timeRules ?? [])
    const entity = await this.repo.create({
      code: input.code,
      name: input.name ?? input.code,
      priceDomain: domain,
      purpose,
      versionNo: 1,
      status: 'DRAFT',
      pricingUnit,
      currency: this.currency(input.currency),
      effectiveAt: input.effectiveAt ?? null,
      tiersJson: tiers,
      timeRulesJson: timeRules,
      note: input.note ?? null
    })
    return toPriceBookModel(entity)
  }

  async createVersion(code: string, input: CreatePriceVersionInput): Promise<PriceBookModel> {
    const versions = await this.repo.findByCode(code)
    const latest = versions.at(-1)
    if (!latest) throw new NotFoundError(PricingCodes.NOT_FOUND, { code })
    if (input.priceDomain !== undefined && input.priceDomain !== latest.priceDomain) {
      throw new BusinessError(PricingCodes.INVALID_DOMAIN, { code })
    }
    if (input.purpose !== undefined && input.purpose !== latest.purpose) {
      throw new BusinessError(PricingCodes.INVALID_PURPOSE, { code })
    }
    const pricingUnit = this.pricingUnit(
      input.pricingUnit ?? (latest.pricingUnit === 'CREDIT' ? 'CREDIT' : 'CURRENCY'),
      latest.purpose
    )
    const tiers = this.validateTiers(input.tiers, pricingUnit)
    const timeRules = this.validateTimeRules(input.timeRules ?? [])
    const entity = await this.repo.create({
      code,
      name: input.name ?? latest.name,
      priceDomain: latest.priceDomain,
      purpose: latest.purpose,
      versionNo: latest.versionNo + 1,
      status: 'DRAFT',
      pricingUnit,
      currency: this.currency(input.currency ?? latest.currency),
      effectiveAt: input.effectiveAt ?? null,
      tiersJson: tiers,
      timeRulesJson: timeRules,
      note: input.note ?? null
    })
    return toPriceBookModel(entity)
  }

  async activate(code: string, version: number): Promise<PriceBookModel> {
    const target = await this.requireVersion(code, version)
    if (target.status === 'ARCHIVED') {
      throw new BusinessError(PricingCodes.VERSION_CONFLICT, { code, version, reason: 'archived version is immutable' })
    }
    const active = await this.repo.findActive(target.priceDomain, target.purpose, code)
    if (active && active.priceBookId !== target.priceBookId) {
      await this.repo.update(active.priceBookId, { status: 'ARCHIVED' })
    }
    const updated = await this.repo.update(target.priceBookId, {
      status: 'ACTIVE',
      effectiveAt: target.effectiveAt ?? new Date()
    })
    return toPriceBookModel(updated)
  }

  async archive(code: string, version: number): Promise<PriceBookModel> {
    const target = await this.requireVersion(code, version)
    if (target.status === 'ACTIVE') throw new BusinessError(PricingCodes.ACTIVE_CANNOT_ARCHIVE, { code, version })
    if (target.status === 'ARCHIVED') return toPriceBookModel(target)
    const updated = await this.repo.update(target.priceBookId, { status: 'ARCHIVED' })
    return toPriceBookModel(updated)
  }

  async resolve(priceDomain: string, purpose: string, code: string): Promise<PriceBookModel> {
    const entity = await this.repo.findActive(priceDomain, purpose, code)
    if (!entity) throw new BusinessError(PricingCodes.RESOLVE_FAILED, { code, purpose, priceDomain })
    return toPriceBookModel(entity)
  }

  async hasPriceBook(priceDomain: string, purpose: string, code: string): Promise<boolean> {
    const versions = await this.repo.findByCode(code)
    return versions.some((row) => row.priceDomain === priceDomain && row.purpose === purpose)
  }

  private async requireVersion(code: string, version: number): Promise<PriceBookEntity> {
    const entity = await this.repo.findByCodeAndVersion(code, version)
    if (!entity) throw new NotFoundError(PricingCodes.NOT_FOUND, { code, version })
    return entity
  }

  private assertDomain(domain: string): string {
    if (!DOMAINS.has(domain)) throw new BusinessError(PricingCodes.INVALID_DOMAIN, { priceDomain: domain })
    return domain
  }

  private assertPurpose(purpose: string): string {
    if (!PURPOSES.has(purpose)) throw new BusinessError(PricingCodes.INVALID_PURPOSE, { purpose })
    return purpose
  }

  private assertCode(code: string): void {
    if (!/^[a-z0-9][a-z0-9._-]{1,63}$/i.test(code)) {
      throw new ValidationError([{ field: 'code', code: 'INVALID', message: 'invalid price book code' }])
    }
  }

  private currency(currency: string | undefined): string {
    const value = (currency ?? 'USD').toUpperCase()
    if (!/^[A-Z]{3}$/.test(value)) {
      throw new ValidationError([{ field: 'currency', code: 'INVALID', message: 'currency must be ISO 4217' }])
    }
    return value
  }

  private pricingUnit(raw: string | undefined, purpose: string): PriceBookPricingUnit {
    const value = (raw ?? 'CURRENCY').trim().toUpperCase()
    if (value !== 'CURRENCY' && value !== 'CREDIT') {
      throw new BusinessError(PricingCodes.INVALID_TIERS, { reason: 'pricingUnit must be CURRENCY or CREDIT' })
    }
    if (value === 'CREDIT' && purpose !== 'SELL') {
      throw new BusinessError(PricingCodes.INVALID_TIERS, { reason: 'credit pricing is only supported for SELL price books' })
    }
    return value
  }

  private validateTiers(tiers: PriceTier[], pricingUnit: PriceBookPricingUnit = 'CURRENCY'): PriceTier[] {
    if (!Array.isArray(tiers) || tiers.length === 0) {
      throw new BusinessError(PricingCodes.INVALID_TIERS, { reason: 'tiers required' })
    }
    let previousUpto = 0
    for (const tier of tiers) {
      if (tier.upto !== null && (!Number.isInteger(tier.upto) || tier.upto <= previousUpto)) {
        throw new BusinessError(PricingCodes.INVALID_TIERS, { reason: 'upto must increase' })
      }
      if (tier.upto !== null) previousUpto = tier.upto
      if (pricingUnit === 'CREDIT') {
        // Credit mode: tier values are tokens per 1 credit and must be strictly positive.
        this.assertPositive(tier.input, 'input')
        this.assertPositive(tier.output, 'output')
        if (tier.cacheRead !== null) this.assertPositive(tier.cacheRead, 'cacheRead')
        if (tier.cacheWrite !== null) this.assertPositive(tier.cacheWrite, 'cacheWrite')
      } else {
        this.assertAmount(tier.input, 'input')
        this.assertAmount(tier.output, 'output')
        if (tier.cacheRead !== null) this.assertAmount(tier.cacheRead, 'cacheRead')
        if (tier.cacheWrite !== null) this.assertAmount(tier.cacheWrite, 'cacheWrite')
      }
    }
    return tiers
  }

  private assertPositive(value: string, field: string): void {
    const numeric = Number(value)
    if (!Number.isFinite(numeric) || numeric <= 0) {
      throw new BusinessError(PricingCodes.INVALID_TIERS, { field, reason: 'must be > 0' })
    }
  }

  private validateTimeRules(rules: PriceTimeRule[]): PriceTimeRule[] {
    for (const rule of rules) {
      if (!Array.isArray(rule.days) || rule.days.length === 0) {
        throw new BusinessError(PricingCodes.INVALID_TIERS, { reason: 'time rule days required' })
      }
      if (!/^\d{2}:\d{2}$/.test(rule.start) || !/^\d{2}:\d{2}$/.test(rule.end)) {
        throw new BusinessError(PricingCodes.INVALID_TIERS, { reason: 'invalid time rule' })
      }
      this.assertAmount(rule.multiplier, 'multiplier')
    }
    return rules
  }

  private assertAmount(value: string, field: string): void {
    const numeric = Number(value)
    if (!Number.isFinite(numeric) || numeric < 0) {
      throw new BusinessError(PricingCodes.INVALID_TIERS, { field })
    }
  }
}
