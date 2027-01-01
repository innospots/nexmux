import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { RouteTemplateService } from '../service/route-template.service.js'

/** List route creation templates. */
export function registerListRouteTemplatesEndpoint(context: Context, _runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.route.list-route-templates',
    method: 'GET',
    path: '/api/d/route-templates',
    summary: 'List route templates',
    tags: ['nexmux-console', 'route'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.routeView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global templates' },
    schema: {},
    handler: () => new RouteTemplateService().list()
  })
}
