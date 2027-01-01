import type { Context } from 'cordis'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { registerListRoutesEndpoint } from './list-routes.endpoint.js'
import { registerReadRouteEndpoint } from './read-route.endpoint.js'
import { registerCreateRouteEndpoint } from './create-route.endpoint.js'
import { registerCreateRouteResourceEndpoint } from './create-route-resource.endpoint.js'
import { registerSaveRouteEndpoint } from './save-route.endpoint.js'
import { registerUpdateRouteResourceEndpoint } from './update-route-resource.endpoint.js'
import { registerDeleteRouteEndpoint } from './delete-route.endpoint.js'
import { registerPublishRouteEndpoint } from './publish-route.endpoint.js'
import { registerPublishRouteResourceEndpoint } from './publish-route-resource.endpoint.js'
import { registerEnableRouteEndpoint } from './enable-route.endpoint.js'
import { registerDisableRouteEndpoint } from './disable-route.endpoint.js'
import { registerListRouteVersionsEndpoint } from './list-route-versions.endpoint.js'
import { registerRollbackRouteEndpoint } from './rollback-route.endpoint.js'
import { registerSimulateRouteEndpoint } from './simulate-route.endpoint.js'
import { registerListRouteMemberOptionsEndpoint } from './list-route-member-options.endpoint.js'
import { registerListRouteTemplatesEndpoint } from './list-route-templates.endpoint.js'
import { registerSmartCreateRouteEndpoint } from './smart-create-route.endpoint.js'
import { registerReadRouteMonitorEndpoint } from './read-route-monitor.endpoint.js'
import { registerReadRouteMonitorLiveEndpoint } from './read-route-monitor-live.endpoint.js'

/** Register all route endpoints (real route service + legacy route-group/monitor adapters). */
export function registerRouteEndpoints(context: Context, runtime: ConsoleRuntime): void {
  registerListRoutesEndpoint(context, runtime)
  registerReadRouteEndpoint(context, runtime)
  registerCreateRouteEndpoint(context, runtime)
  registerCreateRouteResourceEndpoint(context, runtime)
  registerSaveRouteEndpoint(context, runtime)
  registerUpdateRouteResourceEndpoint(context, runtime)
  registerDeleteRouteEndpoint(context, runtime)
  registerPublishRouteEndpoint(context, runtime)
  registerPublishRouteResourceEndpoint(context, runtime)
  registerEnableRouteEndpoint(context, runtime)
  registerDisableRouteEndpoint(context, runtime)
  registerListRouteVersionsEndpoint(context, runtime)
  registerRollbackRouteEndpoint(context, runtime)
  registerSimulateRouteEndpoint(context, runtime)
  registerListRouteMemberOptionsEndpoint(context, runtime)
  registerListRouteTemplatesEndpoint(context, runtime)
  registerSmartCreateRouteEndpoint(context, runtime)
  registerReadRouteMonitorEndpoint(context, runtime)
  registerReadRouteMonitorLiveEndpoint(context, runtime)
}
