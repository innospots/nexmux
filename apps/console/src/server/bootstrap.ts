import { fileURLToPath } from 'node:url'
import type { ComlinoApplication } from '@comlino/core/runtime'
import { bootstrapAdmin } from '@comlino/admin'
import type { IamService, IdentityService } from '@comlino/console'
import { ensureNexmuxServiceBinding } from './service-auth.js'

const appRoot = fileURLToPath(new URL('../..', import.meta.url))
const DEV_ADMIN_USERNAME = 'admin'
const DEV_ADMIN_PASSWORD = 'pactor123'
const INTERNAL_RESOURCE = 'nexmux.console.internal:read'
const INTERNAL_SERVICE_ROLE = 'nexmux_internal_service'

interface RoleLike {
  id: string
  code: string
  status?: string
}

async function findUser(identity: IdentityService, username: string) {
  return (await identity.listUsers()).find((user) => user.username === username)
}

async function ensureSystemRole(app: ComlinoApplication, roleCode: string): Promise<string> {
  const iam = app.ctx.get('iam') as IamService
  const existing = (await iam.listRoles()).find((role) => role.code === roleCode)
  if (existing) {
    if (existing.status !== 'ACTIVE') await iam.updateRole(existing.id, { status: 'ACTIVE' })
    return existing.id
  }
  const created = await iam.createRole({ code: roleCode, name: roleCode === 'sys_admin' ? '系统管理员' : roleCode, system: true })
  if (roleCode === 'sys_admin') {
    const resources = app.snapshot.resources
      .map((resource) => resource.code)
      .filter((code) => code !== INTERNAL_RESOURCE)
    await iam.setGrants(created.id, resources.map((resourceKey) => ({ resourceKey })))
  }
  return created.id
}

async function bindUserRole(app: ComlinoApplication, userId: string, roleCode: string): Promise<void> {
  const iam = app.ctx.get('iam') as IamService
  const roleId = await ensureSystemRole(app, roleCode)
  const bindings = await iam.listBindings(roleId)
  if (
    !bindings.some(
      (binding) => binding.subjectType === 'user' && binding.subjectId === userId && binding.status === 'ACTIVE'
    )
  ) {
    await iam.createBinding({ roleId, subjectType: 'user', subjectId: userId, scope: { type: 'system' } })
  }
}

async function ensureBootstrapUser(
  app: ComlinoApplication,
  username: string,
  password: string,
  changeRequired: boolean,
  roleCode = 'sys_admin'
): Promise<void> {
  const identity = app.ctx.get('identity') as IdentityService
  const existing = await findUser(identity, username)
  if (existing) {
    await bindUserRole(app, existing.id, roleCode)
    return
  }
  const user = await identity.register(
    {
      username,
      password,
      displayName: username === DEV_ADMIN_USERNAME ? 'Admin' : username,
      ...(username === DEV_ADMIN_USERNAME ? { email: 'admin@nexmux.local' } : {})
    },
    { passwordChangeRequired: changeRequired }
  )
  await bindUserRole(app, user.id, roleCode)
}

/**
 * Keep `nexmux.console.internal:read` reserved for service principals.
 * `bootstrapAdmin()` grants every admin-target resource to `administrator: true`
 * roles, so strip the internal code from any non-service role after bootstrap.
 */
async function isolateInternalResource(app: ComlinoApplication): Promise<void> {
  const iam = app.ctx.get('iam') as IamService
  const roles = (await iam.listRoles()) as RoleLike[]
  for (const role of roles) {
    if (role.code === INTERNAL_SERVICE_ROLE) continue
    const grants = await iam.listGrants(role.id)
    if (!grants.some((grant) => grant.resourceKey === INTERNAL_RESOURCE)) continue
    const remaining = grants
      .filter((grant) => grant.resourceKey !== INTERNAL_RESOURCE)
      .map((grant) => ({
        resourceKey: grant.resourceKey,
        ...(grant.effect !== undefined ? { effect: grant.effect } : {})
      }))
    await iam.setGrants(role.id, remaining)
  }
}

/**
 * Admin startup bootstrap:
 * 1. `config/bootstrap/roles.yaml` and `config/bootstrap/users.yaml` (optional;
 *    users enabled via `enabled: true`), matching the Comlino Admin example;
 * 2. environment bootstrap (`BOOTSTRAP_ADMIN_USERNAME` / `BOOTSTRAP_ADMIN_PASSWORD`);
 * 3. dev-only default administrator (admin / pactor123) unless disabled;
 * 4. service principal role binding (`nexmux.runtime` -> internal snapshot).
 */
export async function bootstrapNexmuxAdmin(app: ComlinoApplication, options: { dev?: boolean } = {}): Promise<void> {
  await bootstrapAdmin(app.ctx, {
    root: appRoot,
    logger: {
      info: () => undefined,
      warn: (message: string) => console.warn(message)
    }
  })

  const username = process.env.BOOTSTRAP_ADMIN_USERNAME
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD
  if (username && password) {
    await ensureBootstrapUser(app, username, password, true, 'sys_admin')
  }

  if (options.dev === true && process.env.NEXMUX_DEV_BOOTSTRAP !== 'false') {
    const devUser = process.env.NEXMUX_DEV_ADMIN_USERNAME ?? DEV_ADMIN_USERNAME
    const devPassword = process.env.NEXMUX_DEV_ADMIN_PASSWORD ?? DEV_ADMIN_PASSWORD
    await ensureBootstrapUser(app, devUser, devPassword, false, 'sys_admin')
  }

  await isolateInternalResource(app)
  await ensureNexmuxServiceBinding(app)
}
