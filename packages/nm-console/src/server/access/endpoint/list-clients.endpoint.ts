import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, queryOf } from '../../shared/endpoint-utils.js'
import { requestBaseUrl } from '../../shared/public-url.js'
import { AccessCompatService } from '../service/access-compat.service.js'

/** List gateways */
export function registerListClientsEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.listClients',
    method: 'GET',
    path: '/api/d/clients',
    summary: 'List gateways',
    tags: ['nexmux-console', 'access'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.clientView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: {},
    handler: (request) => new AccessCompatService(runtime, runtime.forActor(actorOf(request)), requestBaseUrl(request)).list(queryOf(request))
  })
}
