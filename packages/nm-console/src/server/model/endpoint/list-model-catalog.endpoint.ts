import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, queryOf } from '../../shared/endpoint-utils.js'
import { ModelCatalogViewService } from '../service/model-catalog-view.service.js'

/** List the read-only model catalog grouped by model_family. */
export function registerListModelCatalogEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.model.list-catalog',
    method: 'GET',
    path: '/api/d/model-catalog',
    summary: 'List model catalog by model family',
    tags: ['nexmux-console', 'model'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.modelView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: {},
    handler: (request) =>
      new ModelCatalogViewService(runtime.forActor(actorOf(request))).list(queryOf(request))
  })
}
