import { Decimal } from 'decimal.js'
import { LockMode } from '@mikro-orm/core'
import type { DatabaseService } from '@comlino/core/database'
import { LimitCounterEntity } from '../domain/entity/limit-counter.entity.js'
import { LimitCounterRepository } from '../repository/limit-counter.repository.js'

export interface LimitCounterConsumeInput {
  key: string
  delta: number | string
  windowMs: number
  limit?: number
  now?: Date
}

export interface LimitCounterResult {
  key: string
  used: string
  limit?: number
  allowed: boolean
  expiresAt: string
  reset: boolean
}

/** Shared multi-instance counter backed by nm_limit_counter with atomic row updates. */
export class LimitCounterService {
  private readonly repo: LimitCounterRepository

  constructor(private readonly db: DatabaseService) {
    this.repo = new LimitCounterRepository(db)
  }

  async consume(input: LimitCounterConsumeInput): Promise<LimitCounterResult> {
    const now = input.now ?? new Date()
    const delta = new Decimal(input.delta ?? 1)
    if (delta.lt(0)) throw new Error('delta must not be negative')
    const expiresAt = new Date(now.getTime() + Math.max(1, input.windowMs))
    const sqlite = this.db.raw.em.getPlatform().constructor.name.toLowerCase().includes('sqlite')
    const result = await this.db.withEntityManager(async (em) =>
      em.transactional(async (tx) => {
        let row = await tx.findOne(
          LimitCounterEntity,
          { counterKey: input.key },
          sqlite ? {} : { lockMode: LockMode.PESSIMISTIC_WRITE }
        )
        let reset = false
        if (row === null) {
          const created = tx.create(LimitCounterEntity, {
            counterKey: input.key,
            used: delta.toString(),
            windowStart: now,
            expiresAt
          } as never) as unknown as LimitCounterEntity
          tx.persist(created)
          row = created
          reset = true
        } else if (new Date(row.expiresAt).getTime() <= now.getTime()) {
          row.used = delta.toString()
          row.windowStart = now
          row.expiresAt = expiresAt
          reset = true
        } else {
          row.used = new Decimal(row.used).plus(delta).toString()
        }
        await tx.flush()
        return { used: row.used, expiresAt: new Date(row.expiresAt).toISOString(), reset }
      })
    )
    const used = new Decimal(result.used)
    return {
      key: input.key,
      used: used.toString(),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
      allowed: input.limit === undefined ? true : used.lte(input.limit),
      expiresAt: result.expiresAt,
      reset: result.reset
    }
  }

  async used(key: string): Promise<string> {
    const row = await this.repo.findByKey(key)
    return row?.used ?? '0'
  }

  async reset(key: string): Promise<boolean> {
    const row = await this.repo.findByKey(key)
    if (row === null) return false
    return this.repo.delete(row.counterId)
  }

  async cleanupExpired(now: Date = new Date()): Promise<number> {
    const rows = await this.repo.findExpired(now)
    let removed = 0
    for (const row of rows) {
      if (await this.repo.delete(row.counterId)) removed += 1
    }
    return removed
  }
}
