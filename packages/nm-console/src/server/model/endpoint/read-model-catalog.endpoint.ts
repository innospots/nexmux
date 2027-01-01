import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { ModelCatalogViewService } from '../service/model-catalog-view.service.js'

/** Read one model family and its provider instances/route references. */
export function registerReadModelCatalogEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.model.read-catalog',
    method: 'GET',
    path: '/api/d/model-catalog/:family',
    summary: 'Read model catalog entry',
    tags: ['nexmux-console', 'model'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.modelView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: {},
    handler: (request) =>
      new ModelCatalogViewService(runtime.forActor(actorOf(request))).getByFamily(
        decodeURIComponent(paramsOf(request).family ?? '')
      )
  })
}
