import type { Context } from 'cordis'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { registerListClientsEndpoint } from './list-clients.endpoint.js'
import { registerReadClientEndpoint } from './read-client.endpoint.js'
import { registerCreateClientEndpoint } from './create-client.endpoint.js'
import { registerSaveClientEndpoint } from './save-client.endpoint.js'
import { registerDeleteClientEndpoint } from './delete-client.endpoint.js'
import { registerEnableClientEndpoint } from './enable-client.endpoint.js'
import { registerDisableClientEndpoint } from './disable-client.endpoint.js'
import { registerRotateClientAppKeyEndpoint } from './rotate-client-app-key.endpoint.js'
import { registerCreateClientAppKeyEndpoint } from './create-client-app-key.endpoint.js'
import { registerRotateClientAppKeyByIdEndpoint } from './rotate-client-app-key-by-id.endpoint.js'
import { registerRevokeClientAppKeyEndpoint } from './revoke-client-app-key.endpoint.js'
import { registerUpdateClientRouteGrantsEndpoint } from './update-client-route-grants.endpoint.js'
import { registerListClientTemplatesEndpoint } from './list-client-templates.endpoint.js'
import { registerReadClientTemplateEndpoint } from './read-client-template.endpoint.js'
import { registerListClientTemplateCreatedClientsEndpoint } from './list-client-template-created-clients.endpoint.js'
import { registerCreateClientTemplateEndpoint } from './create-client-template.endpoint.js'
import { registerSaveClientTemplateEndpoint } from './save-client-template.endpoint.js'
import { registerEnableClientTemplateEndpoint } from './enable-client-template.endpoint.js'
import { registerDisableClientTemplateEndpoint } from './disable-client-template.endpoint.js'
import { registerDeleteClientTemplateEndpoint } from './delete-client-template.endpoint.js'

/** Register all access endpoints (one route per endpoint file). */
export function registerAccessEndpoints(context: Context, runtime: ConsoleRuntime): void {
  registerListClientsEndpoint(context, runtime)
  registerReadClientEndpoint(context, runtime)
  registerCreateClientEndpoint(context, runtime)
  registerSaveClientEndpoint(context, runtime)
  registerDeleteClientEndpoint(context, runtime)
  registerEnableClientEndpoint(context, runtime)
  registerDisableClientEndpoint(context, runtime)
  registerRotateClientAppKeyEndpoint(context, runtime)
  registerCreateClientAppKeyEndpoint(context, runtime)
  registerRotateClientAppKeyByIdEndpoint(context, runtime)
  registerRevokeClientAppKeyEndpoint(context, runtime)
  registerUpdateClientRouteGrantsEndpoint(context, runtime)
  registerListClientTemplatesEndpoint(context, runtime)
  registerReadClientTemplateEndpoint(context, runtime)
  registerListClientTemplateCreatedClientsEndpoint(context, runtime)
  registerCreateClientTemplateEndpoint(context, runtime)
  registerSaveClientTemplateEndpoint(context, runtime)
  registerEnableClientTemplateEndpoint(context, runtime)
  registerDisableClientTemplateEndpoint(context, runtime)
  registerDeleteClientTemplateEndpoint(context, runtime)
}
