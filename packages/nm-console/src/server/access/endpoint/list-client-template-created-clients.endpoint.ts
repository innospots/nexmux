import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { requestBaseUrl } from '../../shared/public-url.js'
import { ClientTemplateCompatService } from '../service/client-template-compat.service.js'

/** List clients created from template */
export function registerListClientTemplateCreatedClientsEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.listClientTemplateCreatedClients',
    method: 'GET',
    path: '/api/d/client-templates/:code/created-clients',
    summary: 'List clients created from template',
    tags: ['nexmux-console', 'access'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.clientTemplateView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: {},
    handler: (request) => new ClientTemplateCompatService(runtime, runtime.forActor(actorOf(request)), requestBaseUrl(request)).createdClients(paramsOf(request).code ?? '')
  })
}
