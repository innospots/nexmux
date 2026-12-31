import type { Context } from 'cordis'
import type { MockStore } from '../../mock/store.js'
import { registerListClientsEndpoint } from './list-clients.endpoint.js'
import { registerReadClientEndpoint } from './read-client.endpoint.js'
import { registerCreateClientEndpoint } from './create-client.endpoint.js'
import { registerSaveClientEndpoint } from './save-client.endpoint.js'
import { registerEnableClientEndpoint } from './enable-client.endpoint.js'
import { registerDisableClientEndpoint } from './disable-client.endpoint.js'
import { registerRotateClientAppKeyEndpoint } from './rotate-client-app-key.endpoint.js'
import { registerCreateClientAppKeyEndpoint } from './create-client-app-key.endpoint.js'
import { registerRotateClientAppKeyByIdEndpoint } from './rotate-client-app-key-by-id.endpoint.js'
import { registerUpdateClientRouteGrantsEndpoint } from './update-client-route-grants.endpoint.js'
import { registerListClientTemplatesEndpoint } from './list-client-templates.endpoint.js'
import { registerReadClientTemplateEndpoint } from './read-client-template.endpoint.js'
import { registerListClientTemplateCreatedClientsEndpoint } from './list-client-template-created-clients.endpoint.js'
import { registerCreateClientTemplateEndpoint } from './create-client-template.endpoint.js'
import { registerSaveClientTemplateEndpoint } from './save-client-template.endpoint.js'
import { registerEnableClientTemplateEndpoint } from './enable-client-template.endpoint.js'
import { registerDisableClientTemplateEndpoint } from './disable-client-template.endpoint.js'
import { registerDeleteClientTemplateEndpoint } from './delete-client-template.endpoint.js'

/** Register all access mock endpoints (one route per endpoint file). */
export function registerAccessEndpoints(context: Context, store: MockStore): void {
  registerListClientsEndpoint(context, store)
  registerReadClientEndpoint(context, store)
  registerCreateClientEndpoint(context, store)
  registerSaveClientEndpoint(context, store)
  registerEnableClientEndpoint(context, store)
  registerDisableClientEndpoint(context, store)
  registerRotateClientAppKeyEndpoint(context, store)
  registerCreateClientAppKeyEndpoint(context, store)
  registerRotateClientAppKeyByIdEndpoint(context, store)
  registerUpdateClientRouteGrantsEndpoint(context, store)
  registerListClientTemplatesEndpoint(context, store)
  registerReadClientTemplateEndpoint(context, store)
  registerListClientTemplateCreatedClientsEndpoint(context, store)
  registerCreateClientTemplateEndpoint(context, store)
  registerSaveClientTemplateEndpoint(context, store)
  registerEnableClientTemplateEndpoint(context, store)
  registerDisableClientTemplateEndpoint(context, store)
  registerDeleteClientTemplateEndpoint(context, store)
}
