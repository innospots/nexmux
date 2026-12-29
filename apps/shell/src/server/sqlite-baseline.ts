import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import Database from 'better-sqlite3'
import type { ConfigService } from '@comlino/core/config'
import type { ComlinoComponentDefinition } from '@comlino/core/runtime'

/**
 * Local SQLite baseline for the prototype shell.
 *
 * Opens (and creates if missing) the configured SQLite database file and
 * applies the same connection pragmas as the future Comlino database service.
 * Phase 1 has no entities, tables, migrations or business queries; pages and
 * mock APIs remain in-memory.
 */
export function sqliteBaselineComponent(): ComlinoComponentDefinition {
  return {
    id: 'shell.sqlite',
    provides: ['shell.sqlite'],
    inject: ['config', 'logging'],
    apply(ctx) {
      const config = ctx.get('config') as ConfigService
      const database = config.config.database
      if (database?.driver !== 'sqlite') {
        throw new Error('shell.sqlite requires a local SQLite database configuration')
      }
      mkdirSync(dirname(database.connection.filename), { recursive: true })
      const connection = new Database(database.connection.filename)
      connection.pragma('journal_mode = WAL')
      connection.pragma(`busy_timeout = ${Math.max(0, database.options.busyTimeoutMs)}`)
      connection.pragma('foreign_keys = ON')

      const logger = ctx.get('logging')?.get('database')
      logger?.info(
        { driver: 'sqlite', filename: database.connection.filename, entities: 0, tables: 0 },
        'local SQLite baseline initialized'
      )
      ctx.provide('shell.sqlite', {
        driver: 'sqlite',
        filename: database.connection.filename
      })

      return () => {
        connection.close()
      }
    }
  }
}
