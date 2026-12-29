import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { listAuditLogs } from '../../mock/audit.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** List audit logs. */
export function registerListAuditLogsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.audit.list-audit-logs',
    method: 'GET',
    path: '/api/d/audit-logs',
    summary: 'List audit logs',
    tags: ['nexmux-console', 'audit'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => listAuditLogs(store, queryOf(request))
  })
}
