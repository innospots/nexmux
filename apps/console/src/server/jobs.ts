import { resolve } from 'node:path'
import { Cron } from 'croner'
import type { ComlinoApplication } from '@comlino/core/runtime'
import type { DatabaseService } from '@comlino/core/database'
import type { SettingsService } from '@comlino/console'
import type { RuntimeTelemetry } from '@nexmux/nm-runtime'
import {
  AlertService,
  CostReconciliationService,
  DetailLogCleanupService,
  DetailLogStore,
  QuotaCounterReconcileService,
  RollupService,
  StreamUsageAuditService,
  type RollupWindowResult
} from '@nexmux/nm-core'

function databaseOf(app: ComlinoApplication): DatabaseService {
  return app.ctx.get('database') as DatabaseService
}

function telemetryOf(app: ComlinoApplication): RuntimeTelemetry | undefined {
  try {
    const service = app.ctx.get('nexmux.runtime.gateway') as { telemetry?: RuntimeTelemetry } | undefined
    return service?.telemetry
  } catch {
    return undefined
  }
}

export function defaultDetailLogDir(): string {
  return process.env.NEXMUX_DETAIL_LOG_DIR ?? resolve(process.cwd(), 'data', 'detail-logs')
}

/**
 * Aggregate completed windows into nm_metric_aggregate: every minute, the previous hour
 * on hour boundaries, and the previous UTC day at midnight.
 */
export async function runNexmuxRollup(app: ComlinoApplication, at: Date = new Date()): Promise<RollupWindowResult[]> {
  const rollup = new RollupService(databaseOf(app))
  const results = await rollup.rollupRecent({ bucket: 'MINUTE', at, lookbackBuckets: 1 })
  if (at.getUTCMinutes() === 0) {
    results.push(...(await rollup.rollupRecent({ bucket: 'HOUR', at, lookbackBuckets: 1 })))
  }
  if (at.getUTCMinutes() === 0 && at.getUTCHours() === 0) {
    results.push(...(await rollup.rollupRecent({ bucket: 'DAY', at, lookbackBuckets: 1 })))
  }
  return results
}

export interface RollupReconcileResult {
  hours: RollupWindowResult[]
  days: RollupWindowResult[]
}

/** Compensation task: backfill missing HOUR/DAY windows caused by downtime or job failures. */
export async function runNexmuxRollupReconcile(
  app: ComlinoApplication,
  options: { at?: Date; lookbackHours?: number; lookbackDays?: number } = {}
): Promise<RollupReconcileResult> {
  const rollup = new RollupService(databaseOf(app))
  const at = options.at ?? new Date()
  const lookbackHours = Math.max(1, options.lookbackHours ?? 24)
  const lookbackDays = Math.max(1, options.lookbackDays ?? 7)
  const hourEndMs = Math.floor((at.getTime() - 3_600_000) / 3_600_000) * 3_600_000
  const hourStartMs = hourEndMs - (lookbackHours - 1) * 3_600_000
  const dayEndMs = Math.floor((at.getTime() - 86_400_000) / 86_400_000) * 86_400_000
  const dayStartMs = dayEndMs - (lookbackDays - 1) * 86_400_000
  const hours = await rollup.backfillMissing({ bucket: 'HOUR', from: new Date(hourStartMs), to: new Date(hourEndMs) })
  const days = await rollup.backfillMissing({ bucket: 'DAY', from: new Date(dayStartMs), to: new Date(dayEndMs) })
  return { hours, days }
}

/** Evaluate all enabled alert rules against the current window. */
export async function runNexmuxAlertEvaluation(app: ComlinoApplication, at: Date = new Date()) {
  return new AlertService(databaseOf(app), 'system').evaluate(at)
}

/** Rebuild/repair shared quota counters from request logs (idempotent). */
export async function runNexmuxQuotaCounterReconcile(
  app: ComlinoApplication,
  options: { now?: Date; dryRun?: boolean } = {}
) {
  const result = await new QuotaCounterReconcileService(databaseOf(app)).run(options)
  telemetryOf(app)?.recordJobRun('quota-counter-reconcile', 'success', { quotaRepairs: result.repaired })
  return result
}

/** Reconcile stored request costs against frozen pricing snapshots. */
export async function runNexmuxCostReconciliation(
  app: ComlinoApplication,
  options: { from?: Date; to?: Date } = {}
) {
  const result = await new CostReconciliationService(databaseOf(app)).run(options)
  telemetryOf(app)?.recordJobRun('cost-reconciliation', 'success', {
    costChecked: result.checked,
    costMismatches: result.mismatches
  })
  return result
}

/** Audit streaming calls for missing/estimated usage before billing review. */
export async function runNexmuxStreamUsageAudit(
  app: ComlinoApplication,
  options: { from?: Date; to?: Date; now?: Date } = {}
) {
  const result = await new StreamUsageAuditService(databaseOf(app)).run(options)
  telemetryOf(app)?.recordJobRun('stream-usage-audit', 'success', { streamUsageMissing: result.missingUsage })
  return result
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

/** Start the in-process maintenance jobs (rollup, alerts, quota/cost reconcile, cleanup). */
export function startNexmuxJobs(app: ComlinoApplication): NexmuxJobHandles {
  const log = (message: string, error?: unknown): void => {
    const detail = error instanceof Error ? `: ${error.message}` : ''
    console.warn(`[nexmux-jobs] ${message}${detail}`)
  }
  const minuteJob = new Cron('* * * * *', { name: 'nexmux-maintenance', protect: true }, async () => {
    await runNexmuxRollup(app).catch((error) => log('rollup failed', error))
    await runNexmuxAlertEvaluation(app).catch((error) => log('alert evaluation failed', error))
  })
  const quotaReconcileJob = new Cron('*/5 * * * *', { name: 'nexmux-quota-counter-reconcile', protect: true }, async () => {
    await runNexmuxQuotaCounterReconcile(app).catch((error) => log('quota counter reconcile failed', error))
  })
  const costReconcileJob = new Cron('15 * * * *', { name: 'nexmux-cost-reconciliation', protect: true }, async () => {
    await runNexmuxCostReconciliation(app).catch((error) => log('cost reconciliation failed', error))
    await runNexmuxStreamUsageAudit(app).catch((error) => log('stream usage audit failed', error))
  })
  const cleanupJob = new Cron('10 * * * *', { name: 'nexmux-detail-cleanup', protect: true }, async () => {
    await runNexmuxDetailCleanup(app).catch((error) => log('detail cleanup failed', error))
  })
  const rollupReconcileJob = new Cron('*/15 * * * *', { name: 'nexmux-rollup-reconcile', protect: true }, async () => {
    await runNexmuxRollupReconcile(app).catch((error) => log('rollup reconcile failed', error))
  })
  return {
    stop() {
      minuteJob.stop()
      quotaReconcileJob.stop()
      costReconcileJob.stop()
      cleanupJob.stop()
      rollupReconcileJob.stop()
    }
  }
}
