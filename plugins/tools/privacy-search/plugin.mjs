import { privacySearchTool } from './tools/privacy-search.mjs'

/** Entry aggregates per-tool modules into the standard plugin tool function. */
export function tools(context) {
  return [privacySearchTool(context)]
}

export function diagnostics(context) {
  return {
    provider: context?.config?.provider ?? 'searxng',
    endpoint: context?.config?.endpoint ?? null,
    hasApiKey: typeof context?.secrets?.apiKey === 'string' && context.secrets.apiKey.length > 0
  }
}
