import { NotFoundError, ValidationError } from '@comlino/base'
import type { ConsoleRuntime, RuntimeProviderTemplateSeed } from '../../runtime/console-runtime.js'
import { includesText, str } from '../../shared/query.js'
import type { ProviderTemplateListResult, ProviderTemplateVo } from '../domain/vo/provider.vo.js'

const CATEGORY_LABELS: Record<string, string> = {
  vendor: '厂商直连',
  cloud: '云平台',
  relay: '中转代理',
  local: '本地部署'
}

const PROTOCOL_LABELS: Record<string, string> = {
  'openai-chat': 'OpenAI Chat',
  'openai-completions': 'OpenAI Chat',
  'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic Messages',
  'google-generative-ai': 'Google Generative AI'
}

interface ProviderSeedInfo {
  code: string
  available: boolean
}

/**
 * Provider template registry adapter backed by function plugins (for example
 * the official `default-providers` plugin). With no plugin installed the
 * catalog is empty; core never seeds providers or templates.
 */
export class ProviderTemplateService {
  constructor(private readonly runtime: ConsoleRuntime) {}

  private seeds(): RuntimeProviderTemplateSeed[] {
    return this.runtime.pluginRegistry()?.providerTemplates() ?? []
  }

  private async providers(): Promise<ProviderSeedInfo[]> {
    const listed = await this.runtime.forActor('system').providerQuery.list({ page: 1, pageSize: 200 })
    return listed.items.map((provider) => ({
      code: provider.code,
      available: provider.available,
      sourceTemplate: provider.sourceTemplate ?? ''
    }) as ProviderSeedInfo & { sourceTemplate: string }).filter((provider) => provider.sourceTemplate !== undefined)
  }

  private toVo(seed: RuntimeProviderTemplateSeed, installed?: { code: string; available: boolean }): ProviderTemplateVo {
    const category = (seed.category ?? 'vendor') as ProviderTemplateVo['category']
    const capabilities = seed.capabilities ?? ['text']
    const models = seed.models ?? []
    const protocolLabel = PROTOCOL_LABELS[seed.protocol] ?? seed.protocol
    return {
      code: seed.code,
      name: seed.name,
      icon: seed.icon ?? 'sparkles',
      category,
      categoryLabel: CATEGORY_LABELS[category] ?? category,
      description: seed.description ?? '',
      baseUrl: seed.baseUrl,
      protocol: seed.protocol,
      protocolLabel,
      providerType: seed.providerType ?? 'COMMERCIAL',
      capabilities,
      capabilitiesText: capabilities.join(' · '),
      models,
      modelsText: models.join(' · '),
      installed: installed !== undefined,
      ...(installed !== undefined ? { installedProviderCode: installed.code, installedAvailable: installed.available } : {}),
      ...(seed.vendorKey !== undefined ? { vendorKey: seed.vendorKey } : {}),
      ...(seed.endpoints !== undefined ? { endpoints: seed.endpoints } : {}),
      ...(seed.links !== undefined ? { links: seed.links } : {}),
      ...(seed.i18n !== undefined ? { descriptionI18n: seed.i18n } : {}),
      ...(seed.source !== undefined ? { source: seed.source } : {}),
      ...(seed.adapterId !== undefined ? { adapterId: seed.adapterId } : {})
    }
  }

  private installedFor(seedCode: string, providers: Array<ProviderSeedInfo & { sourceTemplate?: string | null }>): ProviderSeedInfo | undefined {
    const provider = providers.find((item) => item.sourceTemplate === seedCode)
    return provider ? { code: provider.code, available: provider.available } : undefined
  }

  async list(query: Record<string, unknown>): Promise<ProviderTemplateListResult & { page: number; pageSize: number }> {
    const providers = await this.providerList()
    const all = this.seeds().map((seed) => this.toVo(seed, this.installedFor(seed.code, providers)))
    const category = str(query.category) || 'all'
    const keyword = str(query.keyword).trim()
    const installedFilter = str(query.installed)
    const filtered = all.filter((item) => {
      if (category !== 'all' && item.category !== category) return false
      if ((installedFilter === 'true' || installedFilter === 'installed' || installedFilter === '1') && !item.installed) return false
      if ((installedFilter === 'false' || installedFilter === 'available' || installedFilter === '0') && item.installed) return false
      return includesText([item.name, item.code, item.description, item.providerType, ...item.capabilities], keyword)
    })
    const page = Math.max(1, Math.floor(Number(query.page ?? query.pageNo) || 1))
    const pageSize = Math.min(200, Math.max(1, Math.floor(Number(query.pageSize) || 40)))
    const start = (page - 1) * pageSize
    const categoryCounts = new Map<string, number>()
    for (const item of all) categoryCounts.set(item.category, (categoryCounts.get(item.category) ?? 0) + 1)
    return {
      items: filtered.slice(start, start + pageSize),
      total: filtered.length,
      counts: {
        all: all.length,
        installed: all.filter((item) => item.installed).length,
        available: all.filter((item) => item.installed && item.installedAvailable === true).length
      },
      filters: {
        category: [
          { value: 'all', text: `全部 ${all.length}` },
          ...(['vendor', 'cloud', 'relay', 'local'] as const).map((value) => ({
            value,
            text: `${CATEGORY_LABELS[value]} ${categoryCounts.get(value) ?? 0}`
          }))
        ]
      },
      page,
      pageSize
    }
  }

  async getByCode(code: string): Promise<ProviderTemplateVo> {
    const seed = this.seeds().find((item) => item.code === code)
    if (!seed) throw new NotFoundError(undefined, { code })
    const providers = await this.providerList()
    return this.toVo(seed, this.installedFor(code, providers))
  }

  findSeed(code: string): RuntimeProviderTemplateSeed | undefined {
    return this.seeds().find((item) => item.code === code)
  }

  requireCreateTemplate(code: string): RuntimeProviderTemplateSeed {
    const seed = this.findSeed(code)
    if (!seed) {
      throw new ValidationError([{ field: 'templateCode', code: 'UNKNOWN_TEMPLATE', message: `unknown provider template ${code}` }])
    }
    return seed
  }

  private async providerList(): Promise<Array<ProviderSeedInfo & { sourceTemplate?: string | null }>> {
    const listed = await this.runtime.forActor('system').providerQuery.list({ page: 1, pageSize: 200 })
    return listed.items.map((provider) => ({
      code: provider.code,
      available: provider.available,
      sourceTemplate: provider.sourceTemplate
    }))
  }
}
