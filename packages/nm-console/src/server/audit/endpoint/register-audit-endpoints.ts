import type { Context } from 'cordis'
import type { MockStore } from '../../mock/store.js'
import { registerListAuditLogsEndpoint } from './list-audit-logs.endpoint.js'
import { registerReadAuditLogEndpoint } from './read-audit-log.endpoint.js'
import { registerListAuditOperatorsEndpoint } from './list-audit-operators.endpoint.js'
import { registerListOperationAuditsEndpoint } from './list-operation-audits.endpoint.js'
import { registerListLoginLogsEndpoint } from './list-login-logs.endpoint.js'

/** Register all audit mock endpoints (one route per endpoint file). */
export function registerAuditEndpoints(context: Context, store: MockStore): void {
  registerListAuditLogsEndpoint(context, store)
  registerReadAuditLogEndpoint(context, store)
  registerListAuditOperatorsEndpoint(context, store)
  registerListOperationAuditsEndpoint(context, store)
  registerListLoginLogsEndpoint(context, store)
}
