import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf } from '../../shared/endpoint-utils.js'
import { requestBaseUrl } from '../../shared/public-url.js'
import { ClientTemplateCompatService } from '../service/client-template-compat.service.js'

/** Create gateway template */
export function registerCreateClientTemplateEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.createClientTemplate',
    method: 'POST',
    path: '/api/d/client-templates',
    summary: 'Create gateway template',
    tags: ['nexmux-console', 'access'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.clientTemplateManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.client-template.create', resource: NEXMUX_RESOURCE_CODES.clientTemplateManage },
    schema: { body: { type: 'object' } },
    successStatus: 201,
    handler: (request) => new ClientTemplateCompatService(runtime, runtime.forActor(actorOf(request)), requestBaseUrl(request)).create(bodyOf(request))
  })
}
