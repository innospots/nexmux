import type { ConfigSnapshot } from '@nexmux/nm-core'
import { GatewayError, authError } from './errors.js'
import type { AuthenticatedClient, ResolvedRoute } from './types.js'

export interface ClientGrant {
  routeId?: string
  routeCode?: string
  code?: string
  enabled?: boolean
}

function grantsOf(snapshot: ConfigSnapshot, clientId: string): ClientGrant[] {
  const client = snapshot.clients[clientId] as Record<string, unknown> | undefined
  const config = (client?.config ?? {}) as Record<string, unknown>
  const grants = config.routeGrants
  return Array.isArray(grants) ? (grants as ClientGrant[]) : []
}

function grantAllows(grants: ClientGrant[], routeId: string, routeCode: string): boolean {
  return grants.some((grant) => {
    if (grant.enabled === false) return false
    return grant.routeId === routeId || grant.routeCode === routeCode || grant.code === routeCode
  })
}

/** Resolve an external model ID (route alias/code) and enforce client route grants. */
export class GatewayRouteResolver {
  resolve(snapshot: ConfigSnapshot, client: AuthenticatedClient, model: string): ResolvedRoute {
    const trimmed = model.trim()
    if (trimmed === '') throw new GatewayError({ statusCode: 400, code: 'NMX_INVALID_REQUEST', type: 'invalid_request_error', message: 'model is required', param: 'model' })
    let routeEntry: Record<string, unknown> | undefined
    for (const raw of Object.values(snapshot.routes)) {
      const entry = raw as Record<string, unknown>
      if (entry.alias === trimmed || entry.code === trimmed) {
        routeEntry = entry
        break
      }
    }
    if (!routeEntry) {
      throw new GatewayError({ statusCode: 404, code: 'NMX_MODEL_NOT_FOUND', type: 'invalid_request_error', message: `Model not found: ${trimmed}`, param: 'model' })
    }
    if (routeEntry.status !== 'ENABLED') {
      throw new GatewayError({ statusCode: 403, code: 'NMX_ROUTE_DISABLED', type: 'permission_error', message: 'Route is not enabled' })
    }
    const routeId = String(routeEntry.routeId ?? '')
    const routeCode = String(routeEntry.code ?? '')
    if (!grantAllows(grantsOf(snapshot, client.clientId), routeId, routeCode)) {
      throw new GatewayError({ statusCode: 403, code: 'NMX_ROUTE_FORBIDDEN', type: 'permission_error', message: 'Route is not authorized for this client' })
    }
    const config = (routeEntry.config ?? {}) as Record<string, unknown>
    const members = Array.isArray(config.members) ? (config.members as Array<Record<string, unknown>>) : []
    return {
      routeId,
      code: routeCode,
      alias: String(routeEntry.alias ?? routeCode),
      name: String(routeEntry.name ?? routeCode),
      protocol: (routeEntry.protocol as string | null | undefined) ?? null,
      path: (routeEntry.path as string | null | undefined) ?? null,
      strategy: (routeEntry.strategy as string | null | undefined) ?? null,
      config,
      members
    }
  }

  listModels(snapshot: ConfigSnapshot, client: AuthenticatedClient): Array<{ id: string; object: 'model'; owned_by: string }> {
    const clientEntry = snapshot.clients[client.clientId] as Record<string, unknown> | undefined
    if (clientEntry?.allowModelList === false) {
      throw authError('NMX_MODEL_LIST_FORBIDDEN', 'Model listing is disabled for this client', 403)
    }
    const grants = grantsOf(snapshot, client.clientId)
    const items: Array<{ id: string; object: 'model'; owned_by: string }> = []
    for (const raw of Object.values(snapshot.routes)) {
      const entry = raw as Record<string, unknown>
      if (entry.status !== 'ENABLED') continue
      if (!grantAllows(grants, String(entry.routeId), String(entry.code))) continue
      items.push({ id: String(entry.alias ?? entry.code), object: 'model', owned_by: client.clientCode })
    }
    return items
  }
}
