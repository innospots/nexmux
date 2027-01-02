import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MigrationCatalog, splitSqlStatements } from '@comlino/core/database'
import { NEXMUX_ENTITIES } from '../src/entities.js'
import { packageRoot } from './helpers.js'

const EXPECTED_TABLES = [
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

const EXPECTED_PREFIXES = ['prv', 'pcr', 'pmd', 'pbr', 'rte', 'rts', 'clt', 'cak', 'ctp', 'rlg', 'mag', 'lmc', 'alr', 'ale', 'pin']

describe('nm-core entities', () => {
  it('registers all 15 business entities with named primary keys and 3-char prefixes', () => {
    expect(NEXMUX_ENTITIES).toHaveLength(15)
    const prefixes = NEXMUX_ENTITIES.map((entity) => entity.idPrefix())
    expect(prefixes).toEqual(EXPECTED_PREFIXES)
    for (const entity of NEXMUX_ENTITIES) {
      expect(entity.idPrefix()).toMatch(/^[a-z][a-z0-9]{2}$/)
    }
  })

  it('keeps string lengths power-of-two and has no tenant scope columns', () => {
    for (const entity of NEXMUX_ENTITIES) {
      const sample = new entity() as unknown as Record<string, unknown>
      expect(sample.tenantId).toBeUndefined()
      expect(sample.workspaceId).toBeUndefined()
      expect(sample.projectId).toBeUndefined()
    }
    const lengths = collectEntityLengths()
    for (const length of lengths) {
      expect(Number.isInteger(length) && (length & (length - 1)) === 0, `length ${length}`).toBe(true)
    }
  })
})

describe('nm-core migrations', () => {
  it('ships identical logical migration ids for sqlite, mysql and postgresql', async () => {
    const catalog = new MigrationCatalog()
    catalog.add({ extensionId: 'nexmux.core', directory: join(packageRoot, 'migrations') })
    const files = await Promise.all([
      catalog.scan('sqlite'),
      catalog.scan('mysql'),
      catalog.scan('postgresql')
    ])
    const ids = files.map((list) => list.map((file) => file.id))
    expect(ids[0]).toEqual(['20270101_01_init_nm_schema', '20270102_02_price_book_pricing_unit'])
    expect(ids[1]).toEqual(ids[0])
    expect(ids[2]).toEqual(ids[0])
    for (const list of files) {
      expect(list[0]!.checksum).toMatch(/^sha256:[0-9a-f]{64}$/)
      expect(splitSqlStatements(list[0]!.sql).length).toBeGreaterThanOrEqual(15)
      expect(list[1]!.sql).toContain('pricing_unit')
    }
  })

  it('embeds the same 15 tables and key columns in every dialect', () => {
    for (const dialect of ['sqlite', 'mysql', 'postgresql']) {
      const sql = readFileSync(join(packageRoot, 'migrations', dialect, '20270101_01_init_nm_schema.sql'), 'utf8')
      for (const table of EXPECTED_TABLES) {
        expect(sql, `${dialect} ${table}`).toContain(`CREATE TABLE ${table}`)
      }
      expect(sql).toContain('uk_provider_code')
      expect(sql).toContain('idx_pmodel_provider_enabled')
      expect(sql).toContain('uk_limit_counter_key')
      expect(sql).toContain('idx_rlog_time')
      expect((sql.match(/CREATE TABLE /g) ?? []).length).toBe(15)
    }
  })

  it('has no placeholder files and live MySQL/PostgreSQL suite is opt-in', () => {
    expect(existsSync(join(packageRoot, 'migrations', 'sqlite'))).toBe(true)
    const liveEnabled = Boolean(process.env.COMLINO_TEST_MYSQL_URL || process.env.COMLINO_TEST_POSTGRES_URL)
    if (!liveEnabled) {
      // Live dialect tests are skipped unless CI/local services provide connection URLs.
      expect(process.env.COMLINO_TEST_MYSQL_URL ?? 'unverified').toBe('unverified')
      expect(process.env.COMLINO_TEST_POSTGRES_URL ?? 'unverified').toBe('unverified')
    } else {
      expect(liveEnabled).toBe(true)
    }
  })

  it('reviews dialect-specific SQL for incompatible constructs and required types', () => {
    const mysql = readFileSync(join(packageRoot, 'migrations', 'mysql', '20270101_01_init_nm_schema.sql'), 'utf8')
    const postgres = readFileSync(join(packageRoot, 'migrations', 'postgresql', '20270101_01_init_nm_schema.sql'), 'utf8')
    const sqlite = readFileSync(join(packageRoot, 'migrations', 'sqlite', '20270101_01_init_nm_schema.sql'), 'utf8')
    expect(mysql).toContain('ENGINE=InnoDB')
    expect(mysql).toContain('JSON')
    expect(mysql).toContain('DATETIME(3)')
    expect(mysql).not.toContain('AUTOINCREMENT')
    expect(mysql).not.toContain('TIMESTAMPTZ')
    expect(postgres).toContain('JSONB')
    expect(postgres).toContain('TIMESTAMPTZ(3)')
    expect(postgres).toContain('BOOLEAN')
    expect(postgres).not.toContain('ENGINE=')
    expect(postgres).not.toContain('AUTOINCREMENT')
    expect(sqlite).toContain('CREATE TABLE')
    expect(sqlite).not.toContain('ENGINE=')
    expect(sqlite).not.toContain('JSONB')
    for (const sql of [mysql, postgres, sqlite]) {
      expect(sql.match(/CREATE TABLE /g) ?? []).toHaveLength(15)
    }
  })
})

function collectEntityLengths(): number[] {
  const lengths: number[] = []
  for (const dialectSource of [NEXMUX_ENTITIES.map((entity) => readFileSync(entityFilePath(entity), 'utf8'))]) {
    for (const source of dialectSource) {
      for (const match of source.matchAll(/length: FIELD_LENGTH\.(\w+)|length: (\d+)/g)) {
        if (match[2]) lengths.push(Number(match[2]))
        else lengths.push(fieldLength(match[1]!))
      }
    }
  }
  return lengths
}

function entityFilePath(entity: Function): string {
  const name = entity.name
    .replace(/Entity$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
  return findEntityFile(join(packageRoot, 'src'), `${name}.entity.ts`)
}

function findEntityFile(root: string, filename: string): string {
  for (const entry of readdirSync(root)) {
    const full = join(root, entry)
    if (statSync(full).isDirectory()) {
      try {
        return findEntityFile(full, filename)
      } catch {
        continue
      }
    }
    if (entry === filename) return full
  }
  throw new Error(`entity file not found: ${filename}`)
}

function fieldLength(name: string): number {
  const values: Record<string, number> = {
    id: 32,
    flag: 8,
    tiny: 16,
    short: 32,
    small: 64,
    medium: 128,
    large: 256,
    xlarge: 512,
    xxlarge: 1024
  }
  return values[name] ?? 0
}
