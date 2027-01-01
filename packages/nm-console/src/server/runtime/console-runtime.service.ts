import type { Context } from 'cordis'
import type { AuditService, SettingsService } from '@comlino/console'
import type { DatabaseService } from '@comlino/core/database'
import { ConsoleRuntime } from './console-runtime.js'

/** Create the per-process console runtime from Cordis services. */
export function createConsoleRuntime(ctx: Context): ConsoleRuntime {
  return new ConsoleRuntime({
    db: ctx.get('database') as DatabaseService,
    settings: ctx.get('settings') as SettingsService,
    audit: ctx.get('audit') as AuditService,
    serviceLookup: (key) => ctx.get(key)
  })
}
