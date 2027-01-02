import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { requestBaseUrl } from '../../shared/public-url.js'
import { AccessCompatService } from '../service/access-compat.service.js'

/** Read gateway */
export function registerReadClientEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.readClient',
    method: 'GET',
    path: '/api/d/clients/:code',
    summary: 'Read gateway',
    tags: ['nexmux-console', 'access'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.clientView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: {},
    handler: (request) => new AccessCompatService(runtime, runtime.forActor(actorOf(request)), requestBaseUrl(request)).getByKey(paramsOf(request).code ?? '')
  })
}
