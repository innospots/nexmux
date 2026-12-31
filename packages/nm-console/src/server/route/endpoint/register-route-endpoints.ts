import type { Context } from 'cordis'
import type { MockStore } from '../../mock/store.js'
import { registerListRoutesEndpoint } from './list-routes.endpoint.js'
import { registerReadRouteEndpoint } from './read-route.endpoint.js'
import { registerCreateRouteEndpoint } from './create-route.endpoint.js'
import { registerSaveRouteEndpoint } from './save-route.endpoint.js'
import { registerDeleteRouteEndpoint } from './delete-route.endpoint.js'
import { registerPublishRouteEndpoint } from './publish-route.endpoint.js'
import { registerEnableRouteEndpoint } from './enable-route.endpoint.js'
import { registerDisableRouteEndpoint } from './disable-route.endpoint.js'
import { registerListRouteVersionsEndpoint } from './list-route-versions.endpoint.js'
import { registerRollbackRouteEndpoint } from './rollback-route.endpoint.js'
import { registerSimulateRouteEndpoint } from './simulate-route.endpoint.js'
import { registerListRouteGroupsEndpoint } from './list-route-groups.endpoint.js'
import { registerReadRouteGroupEndpoint } from './read-route-group.endpoint.js'
import { registerCreateRouteGroupEndpoint } from './create-route-group.endpoint.js'
import { registerSaveRouteGroupEndpoint } from './save-route-group.endpoint.js'
import { registerPublishRouteGroupEndpoint } from './publish-route-group.endpoint.js'
import { registerReadRouteMonitorEndpoint } from './read-route-monitor.endpoint.js'
import { registerReadRouteMonitorLiveEndpoint } from './read-route-monitor-live.endpoint.js'
import { registerListRouteMemberOptionsEndpoint } from './list-route-member-options.endpoint.js'
import { registerListRouteTemplatesEndpoint } from './list-route-templates.endpoint.js'
import { registerSmartCreateRouteEndpoint } from './smart-create-route.endpoint.js'

/** Register all route mock endpoints (one route per endpoint file). */
export function registerRouteEndpoints(context: Context, store: MockStore): void {
  registerListRoutesEndpoint(context, store)
  registerReadRouteEndpoint(context, store)
  registerCreateRouteEndpoint(context, store)
  registerSaveRouteEndpoint(context, store)
  registerDeleteRouteEndpoint(context, store)
  registerPublishRouteEndpoint(context, store)
  registerEnableRouteEndpoint(context, store)
  registerDisableRouteEndpoint(context, store)
  registerListRouteVersionsEndpoint(context, store)
  registerRollbackRouteEndpoint(context, store)
  registerSimulateRouteEndpoint(context, store)
  registerListRouteGroupsEndpoint(context, store)
  registerReadRouteGroupEndpoint(context, store)
  registerCreateRouteGroupEndpoint(context, store)
  registerSaveRouteGroupEndpoint(context, store)
  registerPublishRouteGroupEndpoint(context, store)
  registerReadRouteMonitorEndpoint(context, store)
  registerReadRouteMonitorLiveEndpoint(context, store)
  registerListRouteMemberOptionsEndpoint(context, store)
  registerListRouteTemplatesEndpoint(context, store)
  registerSmartCreateRouteEndpoint(context, store)
}
