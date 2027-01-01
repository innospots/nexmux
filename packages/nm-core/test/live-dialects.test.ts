import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { Context } from 'cordis'
import {
  DatabaseService,
  MigrationCatalog,
  MigrationRunner,
  createOrm,
  type Orm
} from '@comlino/core/database'
import type { DatabaseConfig } from '@comlino/core/config'
import {
  ConfigSnapshotBuilder,
  CredentialCipher,
  LimitCounterService,
  MetricAggregateService,
  NEXMUX_ENTITIES,
  PluginInstanceService,
  RequestLogService,
  RollupService
} from '../src/index.js'
import { packageRoot } from './helpers.js'

const TABLES = [
  'nm_provider',
  'nm_provider_credential',
  'nm_provider_model',
  'nm_price_book',
  'nm_route',
  'nm_route_version',
  'nm_client',
  'nm_client_app_key',
  'nm_client_template',
  'nm_request_log',
  'nm_metric_aggregate',
  'nm_limit_counter',
  'nm_alert_rule',
  'nm_alert_event',
  'nm_plugin_instance'
]

interface DialectSpec {
  name: 'mysql' | 'postgresql'
  env: string
  defaultPort: number
}

const SPECS: DialectSpec[] = [
  { name: 'mysql', env: 'COMLINO_TEST_MYSQL_URL', defaultPort: 3306 },
  { name: 'postgresql', env: 'COMLINO_TEST_POSTGRES_URL', defaultPort: 5432 }
]

function databaseConfigFromUrl(spec: DialectSpec, raw: string): DatabaseConfig {
  const url = new URL(raw)
  const protocol = url.protocol.replace(/:$/, '')
  if (protocol !== 'mysql' && protocol !== 'postgres' && protocol !== 'postgresql') {
    throw new Error(`Unsupported live test database protocol: ${protocol}`)
  }
  const database = url.pathname.replace(/^\//, '')
  if (database === '') throw new Error(`${spec.env} must include a database name`)
  return {
    driver: spec.name,
    connection: {
      host: url.hostname || '127.0.0.1',
      port: url.port === '' ? spec.defaultPort : Number(url.port),
      database,
      user: decodeURIComponent(url.username || (spec.name === 'mysql' ? 'root' : 'postgres')),
      password: decodeURIComponent(url.password),
      tls: false
    },
    pool: { max: 5, idleTimeoutMs: 5_000, connectTimeoutMs: 10_000 }
  }
}

const cipher = new CredentialCipher(Buffer.alloc(32, 23))

for (const spec of SPECS) {
  const rawUrl = process.env[spec.env]
  const enabled = rawUrl !== undefined && rawUrl.trim() !== ''
  describe.skipIf(!enabled)(`live ${spec.name} dialect`, () => {
    let orm: Orm
    let db: DatabaseService

    beforeAll(async () => {
      const config = databaseConfigFromUrl(spec, rawUrl!.trim())
      orm = await createOrm({ database: config, entities: [...NEXMUX_ENTITIES] })
      db = new DatabaseService(new Context(), orm)
      const connection = db.raw.em.getConnection()
      if (spec.name === 'mysql') await connection.execute('SET FOREIGN_KEY_CHECKS = 0')
      for (const table of ['cm_extension_migration', ...TABLES]) {
        await connection.execute(`DROP TABLE IF EXISTS ${table}`)
      }
      if (spec.name === 'mysql') await connection.execute('SET FOREIGN_KEY_CHECKS = 1')
    })

    afterAll(async () => {
      if (db !== undefined) await db.close()
    })

    it('runs the dialect migration, key reads/writes, concurrent counters, snapshot and aggregate rollup', async () => {
      const catalog = new MigrationCatalog()
      catalog.add({ extensionId: 'nexmux.core', directory: join(packageRoot, 'migrations') })
      const runner = new MigrationRunner(db, catalog, databaseConfigFromUrl(spec, rawUrl!.trim()))
      await runner.run({ dialect: spec.name, lock: false })
      // Re-running migrations is idempotent.
      await runner.run({ dialect: spec.name, lock: false })

      const connection = db.raw.em.getConnection()
      const applied = (await connection.execute(
        'select extension_id, migration_id, dialect, status from cm_extension_migration'
      )) as Array<Record<string, unknown>>
      expect(applied).toMatchObject([
        { extension_id: 'nexmux.core', migration_id: '20270101_01_init_nm_schema', dialect: spec.name, status: 'APPLIED' }
      ])
      for (const table of TABLES) {
        const rows = (await connection.execute(`select count(*) as total from ${table}`)) as Array<Record<string, unknown>>
        expect(Number(Object.values(rows[0] ?? {})[0] ?? -1), table).toBe(0)
      }

      // Request log idempotent upsert + query.
      const logs = new RequestLogService(db)
      const now = new Date('2027-01-01T12:00:00.000Z')
      await logs.record({
        requestId: 'live-1',
        clientId: 'clt_live',
        routeCode: 'general',
        providerId: 'prv_live',
        modelFamily: 'openai:gpt',
        status: 'SUCCESS',
        httpStatus: 200,
        latencyMs: 120,
        ttftMs: 20,
        attempts: 1,
        inputTokens: 100,
        outputTokens: 50,
        totalTokens: 150,
        cost: '0.001',
        billed: '0.002',
        requestedAt: now,
        completedAt: now,
        subjectJson: { providerCode: 'openai', providerName: 'OpenAI', displayName: 'GPT-6', clientCode: 'gw-live', clientName: 'Live Gateway' },
        usageJson: { cacheReadTokens: 10 }
      })
      await logs.record({ requestId: 'live-1', status: 'SUCCESS', inputTokens: 110, outputTokens: 55, totalTokens: 165, cost: '0.0015', billed: '0.003', requestedAt: now, completedAt: now })
      const queried = await logs.query({ from: new Date(now.getTime() - 60_000), to: new Date(now.getTime() + 60_000) })
      expect(queried.total).toBe(1)
      expect(queried.items[0]).toMatchObject({ requestId: 'live-1', totalTokens: 165 })
      expect(Number(queried.items[0]?.cost)).toBeCloseTo(0.0015, 8)
      expect(Number(queried.items[0]?.billed)).toBeCloseTo(0.003, 8)

      // Metric aggregate unique upsert + day rollup.
      const aggregates = new MetricAggregateService(db)
      await aggregates.upsert({ bucket: 'DAY', bucketStart: now, dimensionType: 'TOTAL', dimensionKey: 'all', metrics: { requests: 1 } })
      await aggregates.upsert({ bucket: 'DAY', bucketStart: now, dimensionType: 'TOTAL', dimensionKey: 'all', metrics: { requests: 2 } })
      const stored = await aggregates.list({ bucket: 'DAY', dimensionType: 'TOTAL' })
      expect(stored).toHaveLength(1)
      expect(stored[0]?.metrics).toMatchObject({ requests: 2 })
      const rollup = new RollupService(db)
      const rolled = await rollup.rollupWindow({ bucket: 'DAY', bucketStart: now })
      expect(rolled.requests).toBe(1)
      expect(rolled.aggregates).toBeGreaterThan(0)
      expect(await rollup.missingBuckets({ bucket: 'DAY', from: now, to: now })).toHaveLength(0)

      // Concurrent atomic limit counter increments (pessimistic row lock).
      const counters = new LimitCounterService(db)
      await counters.consume({ key: 'live-concurrency', delta: 1, windowMs: 60_000, limit: 15, now })
      const results = await Promise.all(
        Array.from({ length: 20 }, () => counters.consume({ key: 'live-concurrency', delta: 1, windowMs: 60_000, limit: 15, now }))
      )
      expect(results.filter((result) => result.allowed)).toHaveLength(14)
      expect(Number(await counters.used('live-concurrency'))).toBe(21)
      expect(await counters.cleanupExpired(new Date(now.getTime() + 120_000))).toBe(1)

      // Plugin instance encrypted secrets + pendingAuth across two service instances.
      const pluginInstances = new PluginInstanceService(db, cipher)
      const pluginInstancesOther = new PluginInstanceService(db, cipher)
      await pluginInstances.ensureInstalled({ pluginId: 'live-plugin', pluginVersion: '1.0.0', artifactDigest: 'sha256:live' })
      await pluginInstances.setup('live-plugin', { config: { region: 'cn' }, secrets: { apiKey: 'sk-live-secret-value' }, actorId: 'admin' })
      expect(await pluginInstancesOther.resolveSecrets('live-plugin')).toEqual({ apiKey: 'sk-live-secret-value' })
      await pluginInstances.setPendingAuth(
        'live-plugin',
        { method: 'oauth2', state: 'state-live', codeVerifier: 'verifier-live', expiresAt: new Date(now.getTime() + 600_000).toISOString() },
        { actorId: 'admin' }
      )
      const peeked = await pluginInstancesOther.peekPendingAuth('live-plugin', { now })
      expect(peeked).toMatchObject({ status: 'ok', pending: { state: 'state-live' } })
      const consumed = await pluginInstancesOther.consumePendingAuth('live-plugin', { state: 'state-live', method: 'oauth2', now })
      expect(consumed.status).toBe('ok')
      expect((await pluginInstances.consumePendingAuth('live-plugin', { state: 'state-live', now })).status).toBe('missing')
      const rawSecret = JSON.stringify(await connection.execute('select secret_cipher_json, auth_json from nm_plugin_instance'))
      expect(rawSecret).not.toContain('sk-live-secret-value')

      // Config snapshot deterministic hash works against the live dialect.
      const snapshot = await new ConfigSnapshotBuilder(db, { serviceSettings: () => ({ timezone: 'UTC' }) }).build()
      expect(snapshot.snapshotHash).toMatch(/^[0-9a-f]{64}$/)
      expect(snapshot.providers).toEqual({})
    }, 60_000)
  })
}
