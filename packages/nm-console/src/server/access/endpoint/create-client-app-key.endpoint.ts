import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf, paramsOf } from '../../shared/endpoint-utils.js'
import { requestBaseUrl } from '../../shared/public-url.js'
import { AccessCompatService } from '../service/access-compat.service.js'

/** Create gateway AppKey */
export function registerCreateClientAppKeyEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.createClientAppKey',
    method: 'POST',
    path: '/api/d/clients/:id/app-keys',
    summary: 'Create gateway AppKey',
    tags: ['nexmux-console', 'access'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.clientRotateSecret, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.client.app-key.create', resource: NEXMUX_RESOURCE_CODES.clientRotateSecret },
    schema: { body: { type: 'object' } },
    successStatus: 201,
    handler: (request) => new AccessCompatService(runtime, runtime.forActor(actorOf(request)), requestBaseUrl(request)).createAppKey(paramsOf(request).id ?? '', bodyOf(request))
  })
}
