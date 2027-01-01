import type { ProviderModel, ProviderModelView, RouteModel } from '@nexmux/nm-core'
import type { ConsoleRuntime, ConsoleServices } from '../../runtime/console-runtime.js'
import type { ClientInvokeDebugRequest } from '../domain/vo/debug.vo.js'
import { AccessCompatService } from '../../access/service/access-compat.service.js'
import { RouteCompatService } from '../../route/service/route-compat.service.js'

export interface RouterDebugResolution {
  client: { code: string; id: string; name: string }
  route: RouteModel
  provider: ProviderModel
  model: ProviderModelView
  apiKey: string
}

/** Validate client → route → provider model for client debug invocation. */
export class RouterCompat {
  private readonly access: AccessCompatService
  private readonly routes: RouteCompatService

  constructor(
    private readonly runtime: ConsoleRuntime,
    private readonly services: ConsoleServices
  ) {
    this.access = new AccessCompatService(runtime, services)
    this.routes = new RouteCompatService(runtime, services)
  }

  async resolveClient(
    body: ClientInvokeDebugRequest
  ): Promise<RouterDebugResolution | { status: number; message: string }> {
    const clientCode = (body.clientCode ?? '').trim()
    const routeCode = (body.routeCode ?? '').trim()
    if (clientCode === '') return { status: 400, message: 'clientCode is required' }
    if (routeCode === '') return { status: 400, message: 'routeCode is required' }
    const clients = await this.services.client.list({ page: 1, pageSize: 200 })
    const client = clients.items.find((item) => item.code === clientCode || item.clientId === clientCode)
    if (!client) return { status: 404, message: `网关 ${clientCode} 不存在` }
    if (client.status !== 'ENABLED') return { status: 403, message: `网关 ${client.name} 当前不可用（${client.status}）` }
    const route = await this.services.route.getByCode(routeCode).catch(() => null)
    const routeByAlias = route ?? (await this.services.route.list()).find((item) => item.alias === routeCode) ?? null
    if (!routeByAlias) return { status: 404, message: `路由 ${routeCode} 不存在` }
    const clientLegacy = await this.access.recordOf(client)
    const granted = clientLegacy.authRoutes.some((item) => item.code === routeByAlias.code || item.code === routeByAlias.alias)
    if (!granted) return { status: 403, message: `路由 ${routeByAlias.name} 未授权给网关 ${client.name}` }
    if (routeByAlias.status !== 'ENABLED') return { status: 503, message: `路由 ${routeByAlias.name} 未发布或已停用` }
    const members = routeByAlias.config?.members ?? []
    for (const member of members) {
      if (member.status === 'DISABLED') continue
      let chosen: { provider: ProviderModel; model: ProviderModelView } | null = null
      for (const provider of (await this.services.providerQuery.list({ page: 1, pageSize: 200 })).items) {
        const models = await this.services.providerModel.listByProvider(provider.code)
        const model = models.find((item) => item.providerModelId === member.providerModelId)
        if (model) {
          chosen = { provider, model }
          break
        }
      }
      if (!chosen) continue
      if (chosen.provider.status !== 'ENABLED') return { status: 422, message: `供应商 ${chosen.provider.name} 未启用` }
      if (!chosen.model.enabled) return { status: 422, message: `模型 ${chosen.model.displayName ?? chosen.model.upstreamModelId} 未启用` }
      const credentials = await this.services.providerCredential.list(chosen.provider.code)
      const credential = credentials.find((item) => item.status === 'ENABLED')
      if (!credential) return { status: 422, message: `供应商 ${chosen.provider.name} 未配置可用密钥` }
      const apiKey = await this.services.providerCredential.resolveSecret(credential.credentialId)
      return { client: { code: client.code, id: client.clientId, name: client.name }, route: routeByAlias, provider: chosen.provider, model: chosen.model, apiKey }
    }
    return { status: 422, message: `路由 ${routeByAlias.name} 没有可用候选模型` }
  }
}
