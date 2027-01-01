import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { PricingViewService } from '../service/pricing-view.service.js'

export function registerReadPriceBookEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.pricing.read-price-book',
    method: 'GET',
    path: '/api/d/price-books/:code',
    summary: 'Read price book versions',
    tags: ['nexmux-console', 'pricing'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.pricingView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    schema: {},
    handler: (request) =>
      new PricingViewService(runtime, runtime.forActor(actorOf(request))).detail(paramsOf(request).code ?? '')
  })
}
