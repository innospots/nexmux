import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf } from '../../shared/endpoint-utils.js'
import { PricingViewService } from '../service/pricing-view.service.js'

export function registerCreatePriceBookEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.pricing.create-price-book',
    method: 'POST',
    path: '/api/d/price-books',
    summary: 'Create a price book',
    tags: ['nexmux-console', 'pricing'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.pricingManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.pricing.create', resource: NEXMUX_RESOURCE_CODES.pricingManage },
    schema: { body: { type: 'object' } },
    successStatus: 201,
    handler: (request) => new PricingViewService(runtime, runtime.forActor(actorOf(request))).create(bodyOf(request))
  })
}
