import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { requestBaseUrl } from '../../shared/public-url.js'
import { ClientTemplateCompatService } from '../service/client-template-compat.service.js'

/** Read gateway template */
export function registerReadClientTemplateEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.readClientTemplate',
    method: 'GET',
    path: '/api/d/client-templates/:code',
    summary: 'Read gateway template',
    tags: ['nexmux-console', 'access'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.clientTemplateView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: {},
    handler: (request) => new ClientTemplateCompatService(runtime, runtime.forActor(actorOf(request)), requestBaseUrl(request)).getByKey(paramsOf(request).code ?? '')
  })
}
