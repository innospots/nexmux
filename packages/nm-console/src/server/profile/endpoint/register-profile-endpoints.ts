import type { Context } from 'cordis'
import type { MockStore } from '../../mock/store.js'
import { registerReadProfileEndpoint } from './read-profile.endpoint.js'
import { registerUpdateProfileEndpoint } from './update-profile.endpoint.js'
import { registerUpdateProfilePasswordEndpoint } from './update-profile-password.endpoint.js'

/** Register all personal profile mock endpoints (one route per endpoint file). */
export function registerProfileEndpoints(context: Context, store: MockStore): void {
  registerReadProfileEndpoint(context, store)
  registerUpdateProfileEndpoint(context, store)
  registerUpdateProfilePasswordEndpoint(context, store)
}
