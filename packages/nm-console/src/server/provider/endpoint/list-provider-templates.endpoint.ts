import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { listProviderTemplates } from '../../mock/provider-templates.mock.js'
import { queryOf } from '../../shared/endpoint-utils.js'

/** List curated provider templates for onboarding. */
export function registerListProviderTemplatesEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.list-provider-templates',
    method: 'GET',
    path: '/api/d/provider-templates',
    summary: 'List provider onboarding templates',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => listProviderTemplates(store, queryOf(request))
  })
}
