import { type DataRepository, type DatabaseService } from '@comlino/core/database'
import { PriceBookEntity } from '../domain/entity/price-book.entity.js'

const CREATABLE = [
  'code',
  'name',
  'priceDomain',
  'purpose',
  'versionNo',
  'status',
  'pricingUnit',
  'currency',
  'effectiveAt',
  'tiersJson',
  'timeRulesJson',
  'note'
] as const

const UPDATABLE = ['name', 'status', 'pricingUnit', 'currency', 'effectiveAt', 'tiersJson', 'timeRulesJson', 'note'] as const

/** Persistence gateway for versioned price books. */
export class PriceBookRepository {
  private readonly repo: DataRepository<PriceBookEntity>

  constructor(db: DatabaseService, actorId = 'system') {
    this.repo = db.globalRepository(PriceBookEntity, {
      idField: 'priceBookId',
      actorId,
      creatableFields: [...CREATABLE],
      updatableFields: [...UPDATABLE],
      allowedSorts: ['code', 'versionNo', 'effectiveAt', 'createdAt']
    })
  }

  findById(priceBookId: string): Promise<PriceBookEntity> {
    return this.repo.findById(priceBookId)
  }

  findByCode(code: string): Promise<PriceBookEntity[]> {
    return this.repo.find({ code }, { orderBy: { versionNo: 'asc' } })
  }

  findByCodeAndVersion(code: string, version: number): Promise<PriceBookEntity | null> {
    return this.repo.findOne({ code, versionNo: version })
  }

  findActive(priceDomain: string, purpose: string, code: string): Promise<PriceBookEntity | null> {
    return this.repo.findOne({ priceDomain, purpose, code, status: 'ACTIVE' })
  }

  findByDomainPurpose(priceDomain: string, purpose: string): Promise<PriceBookEntity[]> {
    return this.repo.find({ priceDomain, purpose }, { orderBy: { code: 'asc', versionNo: 'desc' } })
  }

  findAll(): Promise<PriceBookEntity[]> {
    return this.repo.find({}, { orderBy: { code: 'asc', versionNo: 'asc' } })
  }

  create(data: Record<string, unknown>): Promise<PriceBookEntity> {
    return this.repo.create(data)
  }

  update(priceBookId: string, data: Record<string, unknown>): Promise<PriceBookEntity> {
    return this.repo.update(priceBookId, data)
  }

  delete(priceBookId: string): Promise<boolean> {
    return this.repo.delete(priceBookId)
  }
}
