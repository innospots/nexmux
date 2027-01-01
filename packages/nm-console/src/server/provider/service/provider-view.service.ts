import type { ProviderModel, ProviderModelView } from '@nexmux/nm-core'
import type { ConsoleRuntime, ConsoleServices } from '../../runtime/console-runtime.js'
import { toProviderListResult, toProviderRecord } from '../mapper/provider.mapper.js'
import type { ProviderListResult, ProviderRecord } from '../domain/vo/provider.vo.js'

/** Read-side composition of provider records with models, credentials and routes. */
export class ProviderViewService {
  constructor(
    private readonly runtime: ConsoleRuntime,
    private readonly services: ConsoleServices
  ) {}

  async list(query: Record<string, unknown>): Promise<ProviderListResult & { page: number; pageSize: number }> {
    const providers = await this.allRecords()
    return toProviderListResult(providers, query)
  }

  async getByCode(code: string): Promise<ProviderRecord> {
    const model = await this.services.providerQuery.getByCode(code)
    return this.recordOf(model)
  }

  async recordOf(model: ProviderModel): Promise<ProviderRecord> {
    const models = await this.services.providerModel.listByProvider(model.code)
    const credentials = await this.services.providerCredential.list(model.code)
    const routes = await this.services.route.list()
    return toProviderRecord(model, models, credentials, routes)
  }

  async modelsOf(code: string): Promise<{ provider: ProviderRecord; models: ProviderModelView[] }> {
    const model = await this.services.providerQuery.getByCode(code)
    const detailModels = await this.services.providerModel.listByProvider(code)
    const credentials = await this.services.providerCredential.list(code)
    const routes = await this.services.route.list()
    return { provider: toProviderRecord(model, detailModels, credentials, routes), models: detailModels }
  }

  private async allRecords(): Promise<ProviderRecord[]> {
    const listed = await this.services.providerQuery.list({ page: 1, pageSize: 200 })
    const routes = await this.services.route.list()
    const result: ProviderRecord[] = []
    for (const provider of listed.items) {
      const models = await this.services.providerModel.listByProvider(provider.code)
      const credentials = await this.services.providerCredential.list(provider.code)
      result.push(toProviderRecord(provider, models, credentials, routes))
    }
    return result
  }
}
