import type { Context } from 'cordis'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { registerActivatePriceVersionEndpoint } from './activate-price-version.endpoint.js'
import { registerArchivePriceVersionEndpoint } from './archive-price-version.endpoint.js'
import { registerCreatePriceBookEndpoint } from './create-price-book.endpoint.js'
import { registerCreatePriceVersionEndpoint } from './create-price-version.endpoint.js'
import { registerListPriceBooksEndpoint } from './list-price-books.endpoint.js'
import { registerReadPriceBookEndpoint } from './read-price-book.endpoint.js'

export function registerPricingEndpoints(context: Context, runtime: ConsoleRuntime): void {
  registerListPriceBooksEndpoint(context, runtime)
  registerCreatePriceBookEndpoint(context, runtime)
  registerReadPriceBookEndpoint(context, runtime)
  registerCreatePriceVersionEndpoint(context, runtime)
  registerActivatePriceVersionEndpoint(context, runtime)
  registerArchivePriceVersionEndpoint(context, runtime)
}
