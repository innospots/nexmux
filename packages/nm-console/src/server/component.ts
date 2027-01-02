import type { Context } from 'cordis'
import { createConsoleRuntime } from './runtime/console-runtime.service.js'
import { registerProviderEndpoints } from './provider/endpoint/register-provider-endpoints.js'
import { registerModelEndpoints } from './model/endpoint/register-model-endpoints.js'
import { registerRouteEndpoints } from './route/endpoint/register-route-endpoints.js'
import { registerAccessEndpoints } from './access/endpoint/register-access-endpoints.js'
import { registerOpsEndpoints } from './ops/endpoint/register-ops-endpoints.js'
import { registerStatsEndpoints } from './stats/endpoint/register-stats-endpoints.js'
import { registerSettingsEndpoints } from './settings/endpoint/register-settings-endpoints.js'
import { registerDebugEndpoints } from './debug/endpoint/register-debug-endpoints.js'
import { registerInternalConfigEndpoints } from './config/endpoint/register-internal-endpoints.js'
import { registerModelCatalogEndpoints } from './model/endpoint/register-model-catalog-endpoints.js'
import { registerPricingEndpoints } from './pricing/endpoint/register-pricing-endpoints.js'
import { registerPluginEndpoints } from './plugin/endpoint/register-plugin-endpoints.js'
import { registerMonitorEndpoints } from './monitor/endpoint/register-monitor-endpoints.js'

/**
 * Nexmux Console Cordis plugin.
 *
 * Registers every `/api/d/**` route through `ApiRegistry`. All features receive
 * the shared `ConsoleRuntime` and are backed by nm-core services + MikroORM
 * entities (SQLite for local dev, MySQL/PostgreSQL for shared/production use).
 */
export default function component(context: Context): () => void {
  const runtime = createConsoleRuntime(context)
  registerProviderEndpoints(context, runtime)
  registerModelEndpoints(context, runtime)
  registerRouteEndpoints(context, runtime)
  registerAccessEndpoints(context, runtime)
  registerOpsEndpoints(context, runtime)
  registerStatsEndpoints(context, runtime)
  registerSettingsEndpoints(context, runtime)
  registerDebugEndpoints(context, runtime)
  registerInternalConfigEndpoints(context, runtime)
  registerModelCatalogEndpoints(context, runtime)
  registerPricingEndpoints(context, runtime)
  registerPluginEndpoints(context, runtime)
  registerMonitorEndpoints(context, runtime)
  return () => undefined
}

component.inject = ['api', 'database', 'settings', 'audit']
