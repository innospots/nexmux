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
import { NEXMUX_ENTITIES } from '@nexmux/nm-core'
import component from '../src/server/component.js'
import type { RuntimePluginRegistry } from '../src/server/runtime/console-runtime.js'
import { TestApiRegistry, invoke, type InvokeInput } from './helpers.js'

process.env.COMLINO_MASTER_KEY ??= 'nexmux-console-test-master-key-0123456789abcdef'
process.env.ADMIN_AUTH_KEY ??= 'nexmux-console-test-admin-key-0123456789abcdef'

const migrationsRoot = fileURLToPath(new URL('../../nm-core/migrations', import.meta.url))

export interface SettingsEntry {
  key: string
  scopeKey?: string
  value: unknown
}

export class MemorySettingsService {
  readonly entries = new Map<string, SettingsEntry>()
  readonly setCalls: Array<{ key: string; scopeKey?: string; value: unknown; actor?: unknown }> = []

  async get(key: string): Promise<unknown> {
    return this.entries.get(key)?.value
  }

  async list(): Promise<SettingsEntry[]> {
    return [...this.entries.values()]
  }

  async set(input: { key: string; scopeKey?: string; value: unknown; actor?: unknown }): Promise<unknown> {
    this.setCalls.push(input)
    this.entries.set(input.key, { key: input.key, scopeKey: input.scopeKey, value: input.value })
    return { key: input.key, value: input.value }
  }
}

export interface HarnessHooks {
  live?: { snapshot(input?: Record<string, unknown>): unknown } | undefined
  debug?: {
    invoke(request: unknown): Promise<Record<string, unknown>>
    stream?(request: unknown): AsyncIterable<{ delta?: string; meta?: Record<string, unknown> }>
  } | undefined
  plugins?: RuntimePluginRegistry | undefined
}

export interface ConsoleHarness {
  api: TestApiRegistry
  db: DatabaseService
  orm: Orm
  settings: MemorySettingsService
  hooks: HarnessHooks
  cleanup: () => Promise<void>
  call: (input: InvokeInput) => Promise<{ status: number; result: unknown }>
}

/** Create a real migrated SQLite console harness with framework settings/audit stubs. */
export async function createHarness(): Promise<ConsoleHarness> {
  const directory = mkdtempSync(join(tmpdir(), 'nexmux-console-'))
  const filename = join(directory, 'test.sqlite')
  const database: DatabaseConfig = {
    driver: 'sqlite',
    connection: { filename },
    options: { journalMode: 'WAL', busyTimeoutMs: 5000 }
  }
  const orm = await createOrm({ database, entities: [...NEXMUX_ENTITIES] })
  const db = new DatabaseService(new Context(), orm)
  const catalog = new MigrationCatalog()
  catalog.add({ extensionId: 'nexmux.core', directory: migrationsRoot })
  const runner = new MigrationRunner(db, catalog, database)
  await runner.run({ dialect: 'sqlite', lock: false })

  const api = new TestApiRegistry()
  const settings = new MemorySettingsService()
  const hooks: HarnessHooks = {}
  const context = {
    get: (key: string) => {
      if (key === 'api') return api
      if (key === 'database') return db
      if (key === 'settings') return settings
      if (key === 'audit') return { record: async () => undefined, list: async () => [] }
      if (key === 'nexmux.runtime.live') return hooks.live
      if (key === 'nexmux.runtime.debug') return hooks.debug
      if (key === 'nexmux.runtime.plugins') return hooks.plugins
      return undefined
    }
  } as unknown as Context
  component(context)

  return {
    api,
    db,
    orm,
    settings,
    hooks,
    call: (input) => invoke(api, input),
    cleanup: async () => {
      await db.close()
      rmSync(directory, { recursive: true, force: true })
    }
  }
}
