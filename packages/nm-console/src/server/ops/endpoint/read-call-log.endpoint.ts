import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { getCallLog } from '../../mock/ops.mock.js'
import { bodyOf, codeOf, paramsOf, queryOf } from '../../shared/endpoint-utils.js'

/** Read a call log. */
export function registerReadCallLogEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.ops.read-call-log',
    method: 'GET',
    path: '/api/d/call-logs/:id',
    summary: 'Read a call log',
    tags: ['nexmux-console', 'ops'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => getCallLog(store, paramsOf(request).id ?? "")
  })
}
