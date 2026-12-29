import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import type { MockStore } from '../../mock/store.js'
import { getProviderTemplate } from '../../mock/provider-templates.mock.js'
import { paramsOf } from '../../shared/endpoint-utils.js'

/** Read one curated provider template. */
export function registerReadProviderTemplateEndpoint(context: Context, store: MockStore): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.provider.read-provider-template',
    method: 'GET',
    path: '/api/d/provider-templates/:code',
    summary: 'Read a provider onboarding template',
    tags: ['nexmux-console', 'provider'],
    access: { type: 'public' },
    schema: {},
    handler: (request) => getProviderTemplate(store, paramsOf(request).code ?? '')
  })
}
