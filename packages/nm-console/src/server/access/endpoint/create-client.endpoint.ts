import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf } from '../../shared/endpoint-utils.js'
import { requestBaseUrl } from '../../shared/public-url.js'
import { AccessCompatService } from '../service/access-compat.service.js'

/** Create gateway */
export function registerCreateClientEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.createClient',
    method: 'POST',
    path: '/api/d/clients',
    summary: 'Create gateway',
    tags: ['nexmux-console', 'access'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.clientManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.client.create', resource: NEXMUX_RESOURCE_CODES.clientManage },
    schema: { body: { type: 'object' } },
    successStatus: 201,
    handler: (request) => new AccessCompatService(runtime, runtime.forActor(actorOf(request)), requestBaseUrl(request)).create(bodyOf(request))
  })
}
