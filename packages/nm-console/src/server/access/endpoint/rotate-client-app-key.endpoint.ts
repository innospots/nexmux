import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { requestBaseUrl } from '../../shared/public-url.js'
import { AccessCompatService } from '../service/access-compat.service.js'

/** Rotate default AppKey */
export function registerRotateClientAppKeyEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.rotateClientAppKey',
    method: 'POST',
    path: '/api/d/clients/:id/rotate-app-key',
    summary: 'Rotate default AppKey',
    tags: ['nexmux-console', 'access'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.clientRotateSecret, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.client.app-key.rotate', resource: NEXMUX_RESOURCE_CODES.clientRotateSecret },
    schema: {},
    handler: (request) => new AccessCompatService(runtime, runtime.forActor(actorOf(request)), requestBaseUrl(request)).rotateDefaultAppKey(paramsOf(request).id ?? '')
  })
}
