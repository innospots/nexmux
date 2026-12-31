import type { Context } from 'cordis'
import { createMockStore } from './mock/store.js'
import { registerProviderEndpoints } from './provider/endpoint/register-provider-endpoints.js'
import { registerModelEndpoints } from './model/endpoint/register-model-endpoints.js'
import { registerRouteEndpoints } from './route/endpoint/register-route-endpoints.js'
import { registerAccessEndpoints } from './access/endpoint/register-access-endpoints.js'
import { registerOpsEndpoints } from './ops/endpoint/register-ops-endpoints.js'
import { registerStatsEndpoints } from './stats/endpoint/register-stats-endpoints.js'
import { registerAuditEndpoints } from './audit/endpoint/register-audit-endpoints.js'
import { registerSettingsEndpoints } from './settings/endpoint/register-settings-endpoints.js'
import { registerDebugEndpoints } from './debug/endpoint/register-debug-endpoints.js'
import { registerIamEndpoints } from './iam/endpoint/register-iam-endpoints.js'
import { registerProfileEndpoints } from './profile/endpoint/register-profile-endpoints.js'

/**
 * Nexmux Console mock Cordis plugin.
 *
 * Creates one in-memory mock store, registers every `/api/d/**` route through
 * `ApiRegistry` and clears the store on unload. No database, timer or file
 * handle is created; process restart restores the deterministic fixtures.
 */
export default function component(context: Context): () => void {
  const store = createMockStore()
  registerProviderEndpoints(context, store)
  registerModelEndpoints(context, store)
  registerRouteEndpoints(context, store)
  registerAccessEndpoints(context, store)
  registerOpsEndpoints(context, store)
  registerStatsEndpoints(context, store)
  registerAuditEndpoints(context, store)
  registerSettingsEndpoints(context, store)
  registerDebugEndpoints(context, store)
  registerIamEndpoints(context, store)
  registerProfileEndpoints(context, store)
  return () => {
    store.dispose()
  }
}

component.inject = ['api']
