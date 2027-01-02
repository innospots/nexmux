import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf, paramsOf } from '../../shared/endpoint-utils.js'
import { requestBaseUrl } from '../../shared/public-url.js'
import { ClientTemplateCompatService } from '../service/client-template-compat.service.js'

/** Update gateway template */
export function registerSaveClientTemplateEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.saveClientTemplate',
    method: 'PUT',
    path: '/api/d/client-templates/:id',
    summary: 'Update gateway template',
    tags: ['nexmux-console', 'access'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.clientTemplateManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.client-template.update', resource: NEXMUX_RESOURCE_CODES.clientTemplateManage },
    schema: { body: { type: 'object' } },
    handler: (request) => new ClientTemplateCompatService(runtime, runtime.forActor(actorOf(request)), requestBaseUrl(request)).update(paramsOf(request).id ?? '', bodyOf(request))
  })
}
