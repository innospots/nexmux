import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf, codeOf } from '../../shared/endpoint-utils.js'
import { ModelCompatService } from '../service/model-compat.service.js'

/** Invoke model test */
export function registerInvokeTestModelEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.model.invokeTestModel',
    method: 'POST',
    path: '/api/d/ops/model-invoke-test',
    summary: 'Invoke model test',
    tags: ['nexmux-console', 'model'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.debugInvoke, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: {},
    handler: (request) => new ModelCompatService(runtime, runtime.forActor(actorOf(request))).invokeTest(codeOf(request), bodyOf(request))
  })
}
