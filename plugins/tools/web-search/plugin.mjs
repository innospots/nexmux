import { webSearchTool } from './tools/web-search.mjs'

/** Entry aggregates per-tool modules into the standard plugin tool function. */
export function tools(context) {
  return [webSearchTool(context)]
}

export function diagnostics(context) {
  return {
    provider: context?.config?.provider ?? 'tavily',
    endpoint: context?.config?.endpoint ?? null,
    hasApiKey: typeof context?.secrets?.apiKey === 'string' && context.secrets.apiKey.length > 0
  }
}
