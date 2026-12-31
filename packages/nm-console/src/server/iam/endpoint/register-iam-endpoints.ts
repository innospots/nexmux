import type { Context } from 'cordis'
import type { MockStore } from '../../mock/store.js'
import { registerListRolesEndpoint } from './list-roles.endpoint.js'
import { registerReadRoleEndpoint } from './read-role.endpoint.js'
import { registerCreateRoleEndpoint } from './create-role.endpoint.js'
import { registerUpdateRoleStatusEndpoint } from './update-role-status.endpoint.js'
import { registerDeleteRoleEndpoint } from './delete-role.endpoint.js'
import { registerReadResourceCatalogEndpoint } from './read-resource-catalog.endpoint.js'
import { registerReadRoleGrantsEndpoint } from './read-role-grants.endpoint.js'
import { registerSaveRoleGrantsEndpoint } from './save-role-grants.endpoint.js'
import { registerListRoleBindingsEndpoint } from './list-role-bindings.endpoint.js'
import { registerDeleteRoleBindingEndpoint } from './delete-role-binding.endpoint.js'
import { registerListUsersEndpoint } from './list-users.endpoint.js'
import { registerReadUserEndpoint } from './read-user.endpoint.js'
import { registerCreateUserEndpoint } from './create-user.endpoint.js'
import { registerResetUserPasswordEndpoint } from './reset-user-password.endpoint.js'
import { registerDisableUserEndpoint } from './disable-user.endpoint.js'
import { registerListRoleOptionsEndpoint } from './list-role-options.endpoint.js'

/** Register all IAM mock endpoints (one route per endpoint file). */
export function registerIamEndpoints(context: Context, store: MockStore): void {
  registerListRolesEndpoint(context, store)
  registerReadRoleEndpoint(context, store)
  registerCreateRoleEndpoint(context, store)
  registerUpdateRoleStatusEndpoint(context, store)
  registerDeleteRoleEndpoint(context, store)
  registerReadResourceCatalogEndpoint(context, store)
  registerReadRoleGrantsEndpoint(context, store)
  registerSaveRoleGrantsEndpoint(context, store)
  registerListRoleBindingsEndpoint(context, store)
  registerDeleteRoleBindingEndpoint(context, store)
  registerListUsersEndpoint(context, store)
  registerReadUserEndpoint(context, store)
  registerCreateUserEndpoint(context, store)
  registerResetUserPasswordEndpoint(context, store)
  registerDisableUserEndpoint(context, store)
  registerListRoleOptionsEndpoint(context, store)
}
