import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { listCallLogs } from '../../mock/ops.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** List call logs. */
export function registerListCallLogsEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.ops.list-call-logs',
    method: 'GET',
    path: '/api/d/call-logs',
    summary: 'List call logs',
    tags: ['nexmux-console', 'ops'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => listCallLogs(store, queryOf(request))
  })
}
