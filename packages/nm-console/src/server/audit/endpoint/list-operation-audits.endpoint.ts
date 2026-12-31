import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { listOperationAudits } from '../../mock/audit.mock.js'
import { queryOf } from '../../shared/endpoint-utils.js'

/** List operation audit logs in the Comlino admin audit page shape. */
export function registerListOperationAuditsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.audit.list-operation-audits',
    method: 'GET',
    path: '/api/d/audit-operations',
    summary: 'List operation audit logs',
    tags: ['nexmux-console', 'audit'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => listOperationAudits(store, queryOf(request))
  })
}
