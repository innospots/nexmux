import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, codeOf } from '../../shared/endpoint-utils.js'
import { ModelCompatService } from '../service/model-compat.service.js'

/** Disable model */
export function registerDisableModelEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.model.disableModel',
    method: 'POST',
    path: '/api/d/ops/model-disable',
    summary: 'Disable model',
    tags: ['nexmux-console', 'model'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.providerManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.model.disable', resource: NEXMUX_RESOURCE_CODES.providerManage },
    schema: {},
    handler: (request) => new ModelCompatService(runtime, runtime.forActor(actorOf(request))).setStatus(codeOf(request), false)
  })
}
