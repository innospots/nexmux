import type {
  ProviderTemplateListResult,
  ProviderTemplateVo
} from '../provider/domain/vo/provider.vo.js'
import type { ChipFilterItem } from '../shared/domain/vo/common.vo.js'
import { includesText, paginate, str } from '../shared/query.js'
import { mockNotFound } from './mock-helpers.js'
import {
  PROVIDER_CATEGORY_LABELS,
  PROVIDER_PROTOCOL_LABELS,
  createProviderTemplateFixtures,
  type ProviderTemplateSeed
} from './fixtures/provider-templates.fixture.js'
import type { MockStore } from './store.js'

function toTemplateVo(seed: ProviderTemplateSeed, store: MockStore): ProviderTemplateVo {
  const provider = store.state.providers.find((item) => item.code === seed.code)
  return {
    code: seed.code,
    name: seed.name,
    icon: seed.icon,
    category: seed.category,
    categoryLabel: PROVIDER_CATEGORY_LABELS[seed.category],
    description: seed.description,
    baseUrl: seed.baseUrl,
    protocol: seed.protocol,
    protocolLabel: PROVIDER_PROTOCOL_LABELS[seed.protocol] ?? seed.protocol,
    providerType: seed.providerType,
    capabilities: seed.capabilities,
    capabilitiesText: seed.capabilities.join(' · '),
    models: seed.models,
    modelsText: seed.models.join(' · '),
    installed: provider !== undefined,
    ...(provider !== undefined
      ? {
          installedProviderCode: provider.code,
          installedAvailable:
            provider.status === 'enabled' &&
            provider.keyStatus === 'configured' &&
            (provider.lastTest === null || provider.lastTest.ok !== false)
        }
      : {})
  }
}

export function listProviderTemplates(
  store: MockStore,
  query: Record<string, unknown>
): ProviderTemplateListResult & { page: number; pageSize: number } {
  const all = createProviderTemplateFixtures().map((seed) => toTemplateVo(seed, store))
  const keyword = str(query.keyword).trim()
  const category = str(query.category) || 'all'
  const filtered = all.filter((item) => {
    if (category !== 'all' && item.category !== category) return false
    return includesText(
      [item.name, item.code, item.description, item.protocolLabel, ...item.capabilities, ...item.models],
      keyword
    )
  })
  const page = paginate(filtered, query, 30)

  const categories: ChipFilterItem[] = [
    { value: 'all', text: `全部 ${all.length}` },
    { value: 'vendor', text: `${PROVIDER_CATEGORY_LABELS.vendor} ${all.filter((item) => item.category === 'vendor').length}` },
    { value: 'cloud', text: `${PROVIDER_CATEGORY_LABELS.cloud} ${all.filter((item) => item.category === 'cloud').length}` },
    { value: 'relay', text: `${PROVIDER_CATEGORY_LABELS.relay} ${all.filter((item) => item.category === 'relay').length}` },
    { value: 'local', text: `${PROVIDER_CATEGORY_LABELS.local} ${all.filter((item) => item.category === 'local').length}` }
  ]
  return {
    items: page.items,
    total: filtered.length,
    counts: {
      all: all.length,
      installed: all.filter((item) => item.installed).length,
      available: all.filter((item) => item.installed && item.installedAvailable === true).length
    },
    filters: { category: categories },
    page: page.page,
    pageSize: page.pageSize
  }
}

export function getProviderTemplate(store: MockStore, code: string): ProviderTemplateVo {
  const seed = createProviderTemplateFixtures().find((item) => item.code === code)
  if (seed === undefined) mockNotFound(`Provider template ${code}`)
  return toTemplateVo(seed, store)
}
