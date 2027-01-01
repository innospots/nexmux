import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from 'cordis'
import type { DatabaseConfig } from '@comlino/core/config'
import {
  DatabaseService,
  MigrationCatalog,
  MigrationRunner,
  createOrm,
  type Orm
} from '@comlino/core/database'
import { NEXMUX_ENTITIES } from '../src/entities.js'

export const packageRoot = fileURLToPath(new URL('..', import.meta.url))

export interface TestCore {
  orm: Orm
  db: DatabaseService
  database: DatabaseConfig
  cleanup: () => Promise<void>
}

/** Fresh migrated SQLite file database wired through Comlino DatabaseService. */
export async function createTestCore(): Promise<TestCore> {
  const directory = mkdtempSync(join(tmpdir(), 'nexmux-core-'))
  const filename = join(directory, 'test.sqlite')
  const database: DatabaseConfig = {
    driver: 'sqlite',
    connection: { filename },
    options: { journalMode: 'WAL', busyTimeoutMs: 5000 }
  }
  const orm = await createOrm({ database, entities: [...NEXMUX_ENTITIES] })
  const ctx = new Context()
  const db = new DatabaseService(ctx, orm)
  const catalog = new MigrationCatalog()
  catalog.add({ extensionId: 'nexmux.core', directory: join(packageRoot, 'migrations') })
  const runner = new MigrationRunner(db, catalog, database)
  await runner.run({ dialect: 'sqlite', lock: false })
  return {
    orm,
    db,
    database,
    cleanup: async () => {
      await db.close()
      rmSync(directory, { recursive: true, force: true })
    }
  }
}

export function errorCode(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'status' in error) {
    const status = (error as { status?: { code?: string } }).status
    return status?.code
  }
  return undefined
}
