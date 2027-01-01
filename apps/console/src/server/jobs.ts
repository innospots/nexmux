import { resolve } from 'node:path'
import { Cron } from 'croner'
import type { ComlinoApplication } from '@comlino/core/runtime'
import type { DatabaseService } from '@comlino/core/database'
import type { SettingsService } from '@comlino/console'
import {
  AlertService,
  DetailLogCleanupService,
  DetailLogStore,
  RollupService,
  type RollupWindowResult
} from '@nexmux/nm-core'

function databaseOf(app: ComlinoApplication): DatabaseService {
  return app.ctx.get('database') as DatabaseService
}

export function defaultDetailLogDir(): string {
  return process.env.NEXMUX_DETAIL_LOG_DIR ?? resolve(process.cwd(), 'data', 'detail-logs')
}

/** Aggregate the previous minute of request logs into nm_metric_aggregate. */
export async function runNexmuxRollup(app: ComlinoApplication, at: Date = new Date()): Promise<RollupWindowResult[]> {
  return new RollupService(databaseOf(app)).rollupRecent({ bucket: 'MINUTE', at, lookbackBuckets: 1 })
}

/** Evaluate all enabled alert rules against the current window. */
export async function runNexmuxAlertEvaluation(app: ComlinoApplication, at: Date = new Date()) {
  return new AlertService(databaseOf(app), 'system').evaluate(at)
}

/** Prune detail log files and expired request logs/aggregates using framework settings. */
export async function runNexmuxDetailCleanup(
  app: ComlinoApplication,
  options: { now?: Date; detailLogDir?: string } = {}
) {
  const settings = app.ctx.get('settings') as SettingsService | undefined
  const readDays = async (key: string, fallback: number): Promise<number> => {
    const value = await settings?.get(key).catch(() => undefined)
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
  }
  const detailRetentionDays = await readDays('nexmux.service.detailLogRetentionDays', 7)
  const logRetentionDays = await readDays('nexmux.service.logRetentionDays', 30)
  const store = new DetailLogStore(options.detailLogDir ?? defaultDetailLogDir())
  return new DetailLogCleanupService(databaseOf(app), store).run({
    detailRetentionDays,
    logRetentionDays,
    ...(options.now !== undefined ? { now: options.now } : {})
  })
}

export interface NexmuxJobHandles {
  stop(): void
}

/** Start the in-process maintenance jobs (rollup + alerts every minute, cleanup hourly). */
export function startNexmuxJobs(app: ComlinoApplication): NexmuxJobHandles {
  const log = (message: string, error?: unknown): void => {
    const detail = error instanceof Error ? `: ${error.message}` : ''
    console.warn(`[nexmux-jobs] ${message}${detail}`)
  }
  const minuteJob = new Cron('* * * * *', { name: 'nexmux-maintenance', protect: true }, async () => {
    await runNexmuxRollup(app).catch((error) => log('rollup failed', error))
    await runNexmuxAlertEvaluation(app).catch((error) => log('alert evaluation failed', error))
  })
  const cleanupJob = new Cron('10 * * * *', { name: 'nexmux-detail-cleanup', protect: true }, async () => {
    await runNexmuxDetailCleanup(app).catch((error) => log('detail cleanup failed', error))
  })
  return {
    stop() {
      minuteJob.stop()
      cleanupJob.stop()
    }
  }
}
