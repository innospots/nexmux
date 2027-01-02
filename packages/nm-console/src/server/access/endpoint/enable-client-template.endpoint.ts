import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { requestBaseUrl } from '../../shared/public-url.js'
import { ClientTemplateCompatService } from '../service/client-template-compat.service.js'

/** Enable gateway template */
export function registerEnableClientTemplateEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.access.enableClientTemplate',
    method: 'POST',
    path: '/api/d/client-templates/:id/enable',
    summary: 'Enable gateway template',
    tags: ['nexmux-console', 'access'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.clientTemplateManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.client-template.enable', resource: NEXMUX_RESOURCE_CODES.clientTemplateManage },
    schema: {},
    handler: (request) => new ClientTemplateCompatService(runtime, runtime.forActor(actorOf(request)), requestBaseUrl(request)).setStatus(paramsOf(request).id ?? '', true)
  })
}
