import { NotFoundError } from '@comlino/base'
import type { ModelCatalogEntry } from '@nexmux/nm-core'
import type { ConsoleRuntime, ConsoleServices } from '../../runtime/console-runtime.js'
import { includesText, paginate, splitList, str } from '../../shared/query.js'

export interface ModelCatalogRouteRef {
  routeId: string
  code: string
  name: string
  alias: string
  status: string
  memberRole: string
}

export interface ModelCatalogItemVo extends ModelCatalogEntry {
  routes: ModelCatalogRouteRef[]
}

/** Read-only ModelCatalog view aggregating provider models by model_family. */
export class ModelCatalogViewService {
  constructor(
    private readonly services: ConsoleServices
  ) {}

  async list(query: Record<string, unknown>): Promise<{
    items: ModelCatalogItemVo[]
    total: number
    page: number
    pageSize: number
    counts: { all: number; enabled: number; providers: number }
    filters: { providers: Array<{ value: string; text: string }> }
  }> {
    const routes = await this.services.route.list()
    const entries = await this.services.modelCatalog.list()
    const enriched = entries.map((entry) => ({ ...entry, routes: routesFor(entry, routes) }))
    const keyword = str(query.keyword).trim()
    const provChips = splitList(query.provChips ?? query.providers)
    const filtered = enriched.filter((entry) => {
      if (provChips.length > 0 && !entry.providers.some((item) => provChips.includes(item.providerCode))) return false
      return includesText([entry.modelFamily, entry.displayName], keyword)
    })
    const page = paginate(filtered, query, 20)
    const providerCodes = new Set<string>()
    for (const entry of enriched) for (const provider of entry.providers) providerCodes.add(provider.providerCode)
    return {
      items: page.items,
      total: filtered.length,
      page: page.page,
      pageSize: page.pageSize,
      counts: {
        all: enriched.length,
        enabled: enriched.filter((entry) => entry.enabledCount > 0).length,
        providers: providerCodes.size
      },
      filters: {
        providers: [...providerCodes]
          .sort()
          .map((code) => ({ value: code, text: code }))
      }
    }
  }

  async getByFamily(family: string): Promise<ModelCatalogItemVo> {
    const entry = await this.services.modelCatalog.getByFamily(family)
    if (entry === null) throw new NotFoundError()
    const routes = await this.services.route.list()
    return { ...entry, routes: routesFor(entry, routes) }
  }
}

function routesFor(
  entry: ModelCatalogEntry,
  routes: Awaited<ReturnType<ConsoleServices['route']['list']>>
): ModelCatalogRouteRef[] {
  const providerModelIds = new Set(entry.providers.map((item) => item.providerModelId))
  const refs: ModelCatalogRouteRef[] = []
  for (const route of routes) {
    for (const member of route.config?.members ?? []) {
      if (!providerModelIds.has(member.providerModelId)) continue
      refs.push({
        routeId: route.routeId,
        code: route.code,
        name: route.name,
        alias: route.alias,
        status: route.status,
        memberRole: member.memberRole ?? 'PRIMARY'
      })
    }
  }
  return refs
}

export function createModelCatalogViewService(_runtime: ConsoleRuntime, services: ConsoleServices): ModelCatalogViewService {
  return new ModelCatalogViewService(services)
}
