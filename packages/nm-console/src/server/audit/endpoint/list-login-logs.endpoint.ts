import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { listLoginLogs } from '../../mock/audit.mock.js'
import { queryOf } from '../../shared/endpoint-utils.js'

/** List user login audit logs in the Comlino admin login-audit page shape. */
export function registerListLoginLogsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.audit.list-login-logs',
    method: 'GET',
    path: '/api/d/audit-logins',
    summary: 'List login audit logs',
    tags: ['nexmux-console', 'audit'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => listLoginLogs(store, queryOf(request))
  })
}
