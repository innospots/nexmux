import { Context } from 'cordis'
import { ADMIN_OPERATION_ENTITIES, adminRealmEntities } from '@comlino/admin'
import { loadApplicationConfig, type AppProfile, type ApplicationConfig, type DatabaseConfig } from '@comlino/core/config'
import { DatabaseService, MigrationCatalog, MigrationRunner, createOrm, type EntityClassLike } from '@comlino/core/database'
import { ExtensionMigrationCoordinator, loadDeployment } from '@comlino/extensions'
import { consoleEntities } from '@comlino/console'
import { appRoot } from './app.js'

export interface MigrateOptions {
  profile?: AppProfile
  configOverrides?: Record<string, unknown>
}

export interface MigrateResult {
  baseline: 'existing' | 'adopted' | 'applied'
  applied: number
  skipped: number
  failed: number
}

/** Framework entities created by the baseline schema (matches the Admin preset). */
function frameworkEntities() {
  return [
    ...consoleEntities('admin', adminRealmEntities, { workspace: false, project: false }),
    ...ADMIN_OPERATION_ENTITIES
  ] as EntityClassLike[]
}

async function hasFrameworkBaseline(db: DatabaseService, dialect: string): Promise<boolean> {
  const rows = (await db.raw.em.getConnection().execute(
    'select extension_id from cm_extension_migration where extension_id = ? and migration_id = ? and dialect = ?',
    ['comlino.framework', '001_console_schema', dialect]
  )) as Array<Record<string, unknown>>
  return rows.length > 0
}

async function hasFrameworkTables(db: DatabaseService): Promise<boolean> {
  try {
    await db.raw.em.getConnection().execute('select 1 from cm_setting where 1 = 0')
    return true
  } catch {
    return false
  }
}

async function recordFrameworkBaseline(db: DatabaseService, dialect: string): Promise<void> {
  const checksum = `sha256:${Buffer.from(`framework:${dialect}:baseline`).toString('hex')}`
  await db.raw.em.getConnection().execute(
    'insert into cm_extension_migration (extension_id, migration_id, dialect, checksum, status, applied_at) values (?, ?, ?, ?, ?, ?)',
    ['comlino.framework', '001_console_schema', dialect, checksum, 'APPLIED', new Date()]
  )
}

/**
 * Apply the framework baseline (only when absent) followed by every installed
 * extension migration. Equivalent to `comlino db migrate` for shell apps,
 * which the CLI does not discover under `apps/admin`/`apps/portal`.
 */
export async function migrateNexmuxDatabase(options: MigrateOptions = {}): Promise<MigrateResult> {
  const config: ApplicationConfig = await loadApplicationConfig({
    root: appRoot,
    ...(options.profile !== undefined ? { profile: options.profile } : {}),
    ...(options.configOverrides !== undefined ? { overrides: options.configOverrides } : {})
  })
  const database = config.database
  if (!database) throw new Error('No database configured')
  const deployment = await loadDeployment({
    root: appRoot,
    target: 'admin',
    database: database.driver,
    frameworkVersion: '0.5.1',
    allowUnsigned: config.application.profile !== 'prod',
    ...(config.extensionsRoot !== undefined ? { storeRoot: config.extensionsRoot } : {}),
    ...(config.extensionsFile !== undefined ? { desiredPath: config.extensionsFile } : {}),
    ...(config.lockFile !== undefined ? { lockPath: config.lockFile } : {}),
    verifyLock: config.application.profile === 'prod'
  })
  const orm = await createOrm({ database: database as DatabaseConfig, entities: frameworkEntities() })
  const db = new DatabaseService(new Context(), orm)
  try {
    const coordinator = new ExtensionMigrationCoordinator({ db, database: database as DatabaseConfig })
    const runner = new MigrationRunner(db, new MigrationCatalog(), database as DatabaseConfig)
    await runner.ensureTable()
    let baseline: MigrateResult['baseline'] = 'existing'
    if (!(await hasFrameworkBaseline(db, database.driver))) {
      baseline = (await hasFrameworkTables(db)) ? 'adopted' : 'applied'
      if (baseline === 'applied') await db.createSchema()
      await recordFrameworkBaseline(db, database.driver)
    }
    const result = await coordinator.run(deployment.artifacts)
    return { baseline, ...result }
  } finally {
    await db.close()
  }
}
