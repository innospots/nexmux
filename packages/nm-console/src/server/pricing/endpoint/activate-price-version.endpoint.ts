import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, paramsOf } from '../../shared/endpoint-utils.js'
import { PricingViewService, priceBookVersion } from '../service/pricing-view.service.js'

export function registerActivatePriceVersionEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.pricing.activate-version',
    method: 'POST',
    path: '/api/d/price-books/:code/versions/:version/activate',
    summary: 'Activate a price book version',
    tags: ['nexmux-console', 'pricing'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.pricingManage, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform global table' },
    audit: { action: 'nexmux.pricing.version.activate', resource: NEXMUX_RESOURCE_CODES.pricingManage },
    schema: {},
    handler: (request) => {
      const params = paramsOf(request)
      return new PricingViewService(runtime, runtime.forActor(actorOf(request))).activate(
        params.code ?? '',
        priceBookVersion(params.version)
      )
    }
  })
}
