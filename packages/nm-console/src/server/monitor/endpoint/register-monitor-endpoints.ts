import type { Context } from 'cordis'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { registerListAlertRulesEndpoint } from './list-alert-rules.endpoint.js'
import { registerCreateAlertRuleEndpoint } from './create-alert-rule.endpoint.js'
import { registerUpdateAlertRuleEndpoint } from './update-alert-rule.endpoint.js'
import { registerDeleteAlertRuleEndpoint } from './delete-alert-rule.endpoint.js'
import { registerListAlertEventsEndpoint } from './list-alert-events.endpoint.js'
import { registerEvaluateAlertsEndpoint } from './evaluate-alerts.endpoint.js'
import { registerReadCostReconciliationEndpoint } from './read-cost-reconciliation.endpoint.js'

/** Register alert and cost reconciliation endpoints. */
export function registerMonitorEndpoints(context: Context, runtime: ConsoleRuntime): void {
  registerListAlertRulesEndpoint(context, runtime)
  registerCreateAlertRuleEndpoint(context, runtime)
  registerUpdateAlertRuleEndpoint(context, runtime)
  registerDeleteAlertRuleEndpoint(context, runtime)
  registerListAlertEventsEndpoint(context, runtime)
  registerEvaluateAlertsEndpoint(context, runtime)
  registerReadCostReconciliationEndpoint(context, runtime)
}
