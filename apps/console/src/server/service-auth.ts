import type { Context } from 'cordis'
import type { ConfigService } from '@comlino/core/config'
import type { ComlinoApplication, ComlinoComponentDefinition } from '@comlino/core/runtime'
import { TokenService } from '@comlino/core/security'
import {
  NEXMUX_RUNTIME_PRINCIPAL,
  mintNexmuxServiceToken,
  serviceTokenService
} from '@nexmux/nm-runtime'
import type { IamService } from '@comlino/console'
import type {
  AuthProvider,
  AuthenticationRequest,
  AuthenticatedIdentity,
  Principal
} from '@comlino/service'

/** Service name exposing the wrapped auth provider (service tokens + identity). */
export const NEXMUX_SERVICE_AUTH_SERVICE = 'nexmuxServiceAuth'

function bearerOf(headers: AuthenticationRequest['headers']): string | undefined {
  const raw = headers.authorization
  const value = Array.isArray(raw) ? raw[0] : raw
  if (!value) return undefined
  const match = /^Bearer\s+(.+)$/i.exec(value.trim())
  return match?.[1]?.trim()
}

export { NEXMUX_RUNTIME_PRINCIPAL, mintNexmuxServiceToken, serviceTokenService }

/** AuthProvider wrapper: verifies signed service tokens first, then delegates to identity. */
export class ServiceTokenAuthProvider implements AuthProvider {
  constructor(
    private readonly inner: AuthProvider,
    private readonly tokens: TokenService,
    private readonly applicationId: string,
    private readonly realm: Principal['realm']
  ) {}

  private servicePrincipal(request: AuthenticationRequest): Principal | undefined {
    const token = bearerOf(request.headers)
    if (!token || token.split('.').length !== 3) return undefined
    try {
      const payload = this.tokens.verifyAndDecode(token)
      if (payload.kind !== 'service') return undefined
      if (payload.applicationId !== this.applicationId || payload.realm !== this.realm) return undefined
      if (typeof payload.sub !== 'string' || payload.sub === '') return undefined
      return {
        id: payload.sub,
        kind: 'service',
        realm: this.realm,
        displayName: payload.sub,
        ...(typeof payload.scopeKey === 'string' ? { scopeKey: payload.scopeKey } : {})
      }
    } catch {
      return undefined
    }
  }

  async authenticate(request: AuthenticationRequest): Promise<Principal | undefined> {
    const service = this.servicePrincipal(request)
    if (service) return service
    return this.inner.authenticate(request)
  }

  async authenticateIdentity(request: AuthenticationRequest): Promise<AuthenticatedIdentity | undefined> {
    const service = this.servicePrincipal(request)
    if (service) return { principal: service }
    if (this.inner.authenticateIdentity) return this.inner.authenticateIdentity(request)
    const principal = await this.inner.authenticate(request)
    return principal ? { principal } : undefined
  }

  commitScope(sessionId: string, scope: Parameters<NonNullable<AuthProvider['commitScope']>>[1]) {
    return this.inner.commitScope ? this.inner.commitScope(sessionId, scope) : Promise.resolve()
  }

  revalidate(principal: Principal) {
    if (principal.kind === 'service' || principal.kind === 'system') return Promise.resolve(true)
    return this.inner.revalidate ? this.inner.revalidate(principal) : Promise.resolve(true)
  }
}

/** Cordis component exposing `nexmuxServiceAuth` for httpComponent(). */
export function nexmuxServiceAuthComponent(): ComlinoComponentDefinition {
  return {
    id: 'nexmux.service-auth',
    provides: [NEXMUX_SERVICE_AUTH_SERVICE],
    inject: ['identity', 'config'],
    apply(ctx: Context) {
      const identity = ctx.get('identity') as {
        authProvider: AuthProvider
        scopeAccessHandler?: unknown
        verifyCsrf?: (headers: Record<string, string | string[] | undefined>) => boolean | Promise<boolean>
      }
      const config = ctx.get('config') as ConfigService
      const tokens = serviceTokenService()
      const provider = new ServiceTokenAuthProvider(
        identity.authProvider,
        tokens,
        config.config.application.id,
        config.config.application.realm as Principal['realm']
      )
      const service = {
        authProvider: provider,
        ...(identity.scopeAccessHandler !== undefined ? { scopeAccessHandler: identity.scopeAccessHandler } : {}),
        ...(typeof identity.verifyCsrf === 'function'
          ? { verifyCsrf: (headers: Record<string, string | string[] | undefined>) => identity.verifyCsrf!(headers) }
          : {})
      }
      const dispose = ctx.provide(NEXMUX_SERVICE_AUTH_SERVICE, service)
      return typeof dispose === 'function' ? dispose : undefined
    }
  }
}

export interface EnsureServiceBindingInput {
  subject?: string
  roleCode?: string
  resourceKeys?: string[]
}

/** Create/refresh the internal service role and bind a service principal to it. */
export async function ensureNexmuxServiceBinding(
  app: ComlinoApplication,
  input: EnsureServiceBindingInput = {}
): Promise<{ roleId: string; roleCode: string; subject: string }> {
  const iam = app.ctx.get('iam') as IamService
  const subject = input.subject ?? NEXMUX_RUNTIME_PRINCIPAL
  const roleCode = input.roleCode ?? 'nexmux_internal_service'
  const resourceKeys = input.resourceKeys ?? ['nexmux.console.internal:read']
  const existing = (await iam.listRoles()).find((role) => role.code === roleCode)
  const roleId = existing?.id ?? (await iam.createRole({ code: roleCode, name: 'Nexmux 内部服务', system: true })).id
  if (existing && existing.status !== 'ACTIVE') await iam.updateRole(roleId, { status: 'ACTIVE' })
  await iam.setGrants(
    roleId,
    resourceKeys.map((resourceKey) => ({ resourceKey }))
  )
  const bindings = await iam.listBindings(roleId)
  if (
    !bindings.some(
      (binding) => binding.subjectType === 'service' && binding.subjectId === subject && binding.status === 'ACTIVE'
    )
  ) {
    await iam.createBinding({ roleId, subjectType: 'service', subjectId: subject, scope: { type: 'system' } })
  }
  return { roleId, roleCode, subject }
}

