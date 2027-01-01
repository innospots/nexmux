import type { ConsoleServices } from '../../runtime/console-runtime.js'
import { contextLabelOf } from '../../provider/mapper/provider.mapper.js'

export interface RouteMemberOptionVo {
  value: string
  label: string
  code: string
  name: string
  providerCode: string
  providerName: string
  providerIcon: string
  providerModelId: string
  modelFamily: string
  upstreamModelId: string
  contextLabel: string
  enabled: boolean
  status: 'enabled' | 'disabled'
}

/** Route member options are provider model instances directly (no logical model table). */
export class RouteMemberOptionsService {
  constructor(private readonly services: ConsoleServices) {}

  async list(): Promise<{ items: RouteMemberOptionVo[] }> {
    const providers = await this.services.providerQuery.list({ page: 1, pageSize: 200 })
    const providerMap = new Map(providers.items.map((item) => [item.code, item]))
    const catalog = await this.services.modelCatalog.list()
    const items: RouteMemberOptionVo[] = []
    for (const entry of catalog) {
      for (const provider of entry.providers) {
        const meta = providerMap.get(provider.providerCode)
        const context = provider.contextWindow ?? 128000
        items.push({
          value: provider.providerModelId,
          label: `${provider.upstreamModelId}（${provider.providerName}）`,
          code: `${provider.providerCode}~${provider.upstreamModelId}`,
          name: provider.upstreamModelId,
          providerCode: provider.providerCode,
          providerName: provider.providerName,
          providerIcon: meta?.icon ?? 'sparkles',
          providerModelId: provider.providerModelId,
          modelFamily: entry.modelFamily,
          upstreamModelId: provider.upstreamModelId,
          contextLabel: contextLabelOf(context),
          enabled: provider.enabled,
          status: provider.enabled ? 'enabled' : 'disabled'
        })
      }
    }
    return { items }
  }
}
