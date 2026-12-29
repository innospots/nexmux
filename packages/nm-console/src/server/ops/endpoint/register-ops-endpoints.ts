import type { Context } from 'cordis'
import type { MockStore } from '../../mock/store.js'
import { registerListCallLogsEndpoint } from './list-call-logs.endpoint.js'
import { registerReadCallLogEndpoint } from './read-call-log.endpoint.js'
import { registerRequestLogModelOptionsEndpoint } from './request-log-model-options.endpoint.js'
import { registerListCostsEndpoint } from './list-costs.endpoint.js'
import { registerReadCostEndpoint } from './read-cost.endpoint.js'

/** Register all ops mock endpoints (one route per endpoint file). */
export function registerOpsEndpoints(context: Context, store: MockStore): void {
  registerListCallLogsEndpoint(context, store)
  registerReadCallLogEndpoint(context, store)
  registerRequestLogModelOptionsEndpoint(context, store)
  registerListCostsEndpoint(context, store)
  registerReadCostEndpoint(context, store)
}
