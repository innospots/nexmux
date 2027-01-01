import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { authorizationOf, queryOf } from '../../shared/endpoint-utils.js'
import { CallLogExportService } from '../service/call-log-export.service.js'

/** Export redacted call logs as CSV (export permission + field-level policy + audit). */
export function registerExportCallLogsEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.ops.export-call-logs',
    method: 'GET',
    path: '/api/d/call-logs-export',
    summary: 'Export call logs as CSV',
    tags: ['nexmux-console', 'ops'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.opsExport, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global request logs' },
    audit: { action: 'nexmux.call-log.export', resource: NEXMUX_RESOURCE_CODES.opsExport },
    schema: {},
    handler: (request) =>
      new CallLogExportService(runtime.forActor(request.context.principal.id)).export(
        queryOf(request),
        authorizationOf(request)
      )
  })
}
