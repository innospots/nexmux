import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { auditOperators } from '../../mock/audit.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** List audit operators. */
export function registerListAuditOperatorsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.audit.list-audit-operators',
    method: 'GET',
    path: '/api/d/audit-operators',
    summary: 'List audit operators',
    tags: ['nexmux-console', 'audit'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => auditOperators(store)
  })
}
