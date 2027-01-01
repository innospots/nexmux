import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, queryOf } from '../../shared/endpoint-utils.js'
import { MonitorCompatService } from '../service/monitor-compat.service.js'

/** Reconcile stored costs against pricing snapshots. */
export function registerReadCostReconciliationEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.monitor.readCostReconciliation',
    method: 'GET',
    path: '/api/d/cost-reconciliation',
    summary: 'Reconcile stored costs against pricing snapshots',
    tags: ['nexmux-console', 'monitor'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.usageView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform alert evaluation data' },
    schema: {},
    handler: (request) => new MonitorCompatService(runtime, actorOf(request)).costReconciliation(queryOf(request))
  })
}
