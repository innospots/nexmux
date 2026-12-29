import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { getAuditLog } from '../../mock/audit.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Read an audit log. */
export function registerReadAuditLogEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.audit.read-audit-log',
    method: 'GET',
    path: '/api/d/audit-logs/:id',
    summary: 'Read an audit log',
    tags: ['nexmux-console', 'audit'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => getAuditLog(store, paramsOf(request).id ?? "")
  })
}
