import type { Context } from 'cordis'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { registerListCallLogsEndpoint } from './list-call-logs.endpoint.js'
import { registerReadCallLogEndpoint } from './read-call-log.endpoint.js'
import { registerRequestLogModelOptionsEndpoint } from './request-log-model-options.endpoint.js'
import { registerListCostsEndpoint } from './list-costs.endpoint.js'
import { registerReadCostEndpoint } from './read-cost.endpoint.js'
import { registerExportCallLogsEndpoint } from './export-call-logs.endpoint.js'

/** Register all ops endpoints (one route per endpoint file). */
export function registerOpsEndpoints(context: Context, runtime: ConsoleRuntime): void {
  registerListCallLogsEndpoint(context, runtime)
  registerReadCallLogEndpoint(context, runtime)
  registerRequestLogModelOptionsEndpoint(context, runtime)
  registerListCostsEndpoint(context, runtime)
  registerReadCostEndpoint(context, runtime)
  registerExportCallLogsEndpoint(context, runtime)
}
