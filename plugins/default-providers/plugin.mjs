/**
 * Default providers plugin.
 *
 * Provider definitions live in external YAML files under ./providers/ and are
 * loaded by the plugin host via manifest `data.providers`; this module only maps
 * those documents to the standard ProviderTemplate shape.
 */
function providerEntries(context) {
  const documents = Array.isArray(context?.data?.providers) ? context.data.providers : []
  const entries = []
  for (const document of documents) {
    const list = Array.isArray(document?.providers)
      ? document.providers
      : document && typeof document === 'object'
        ? [document]
        : []
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      if (typeof item.code !== 'string' || item.code === '') continue
      if (typeof item.baseUrl !== 'string' || item.baseUrl === '') continue
      if (typeof item.protocol !== 'string' || item.protocol === '') continue
      entries.push(item)
    }
  }
  return entries
}

export function providerTemplates(context) {
  return providerEntries(context).map((item) => ({
    code: item.code,
    name: item.name || item.code,
    icon: item.icon || 'sparkles',
    category: item.category || 'vendor',
    description: item.description || '',
    baseUrl: item.baseUrl,
    protocol: item.protocol,
    providerType: item.providerType || 'COMMERCIAL',
    capabilities: Array.isArray(item.capabilities) && item.capabilities.length > 0 ? item.capabilities : ['text'],
    models: Array.isArray(item.models) ? item.models : [],
    ...(item.vendorKey ? { vendorKey: item.vendorKey } : {}),
    ...(item.endpoints ? { endpoints: item.endpoints } : {}),
    ...(item.links ? { links: item.links } : {}),
    ...(item.i18n ? { i18n: item.i18n } : {}),
    ...(item.source ? { source: item.source } : {}),
    ...(item.adapterId ? { adapterId: item.adapterId } : {})
  }))
}

/**
 * Standard provider adapter contract (special protocol/authentication).
 * Azure OpenAI keeps OpenAI-compatible wire protocol but authenticates with
 * the `api-key` header instead of `Authorization: Bearer`.
 */
export function adapters() {
  return [
    {
      id: 'azure-openai',
      protocols: ['azure-openai'],
      upstreamProtocol: 'openai-chat',
      prepareRequest(input) {
        return {
          headers: { 'api-key': input.credential.secret },
          removeHeaders: ['authorization']
        }
      }
    }
  ]
}

export function diagnostics(context) {
  const entries = providerEntries(context)
  return {
    region: context?.config?.region ?? 'global',
    providerCount: entries.length,
    files: Array.isArray(context?.data?.providers) ? context.data.providers.length : 0,
    hasSharedApiKey: typeof context?.secrets?.apiKey === 'string' && context.secrets.apiKey.length > 0
  }
}
