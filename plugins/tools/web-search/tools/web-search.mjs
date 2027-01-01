function clampInt(value, fallback, min, max) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

function trimBase(url) {
  return String(url ?? '').replace(/\/+$/, '')
}

async function readJson(response, label) {
  if (!response || !response.ok) {
    throw new Error(`${label} upstream returned HTTP ${response?.status ?? 0}`)
  }
  return response.json()
}

/** One tool per file: web_search backed by Tavily / Brave / SearXNG. */
export function webSearchTool(context) {
  return {
    name: 'web_search',
    description: 'Search the public web and return ranked result titles, URLs and snippets.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      additionalProperties: false,
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 512, description: 'Search query' },
        maxResults: { type: 'integer', minimum: 1, maximum: 20 },
        language: { type: 'string', maxLength: 32 }
      }
    },
    outputSchema: {
      type: 'object',
      required: ['query', 'provider', 'results'],
      properties: {
        query: { type: 'string' },
        provider: { type: 'string' },
        results: {
          type: 'array',
          items: {
            type: 'object',
            required: ['title', 'url', 'snippet'],
            properties: { title: { type: 'string' }, url: { type: 'string' }, snippet: { type: 'string' } }
          }
        }
      }
    },
    async handler(args) {
      const provider = String(context?.config?.provider ?? 'tavily').toLowerCase()
      const query = String(args.query ?? '').trim()
      const maxResults = clampInt(args.maxResults ?? context?.config?.maxResults, 5, 1, 20)
      const language = typeof args.language === 'string' && args.language !== '' ? args.language : undefined
      const timeoutMs = clampInt(context?.config?.timeoutMs, 8000, 100, 60000)
      const apiKey = typeof context?.secrets?.apiKey === 'string' ? context.secrets.apiKey : ''
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      timer.unref?.()
      try {
        if (provider === 'tavily') {
          if (apiKey === '') throw new Error('web-search tavily provider requires apiKey')
          const endpoint = String(context?.config?.endpoint ?? '') || 'https://api.tavily.com/search'
          const response = await (context?.fetch ?? fetch)(endpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              api_key: apiKey,
              query,
              max_results: maxResults,
              ...(language !== undefined ? { search_language: language } : {})
            }),
            signal: controller.signal
          })
          const json = await readJson(response, 'web-search tavily')
          const results = (Array.isArray(json.results) ? json.results : []).slice(0, maxResults).map((item) => ({
            title: String(item.title ?? ''),
            url: String(item.url ?? ''),
            snippet: String(item.content ?? item.snippet ?? '')
          }))
          return { query, provider, results }
        }
        if (provider === 'brave') {
          if (apiKey === '') throw new Error('web-search brave provider requires apiKey')
          const endpoint = String(context?.config?.endpoint ?? '') || 'https://api.search.brave.com/res/v1/web/search'
          const url = new URL(endpoint)
          url.searchParams.set('q', query)
          url.searchParams.set('count', String(maxResults))
          if (language !== undefined) url.searchParams.set('search_lang', language)
          const response = await (context?.fetch ?? fetch)(url.toString(), {
            method: 'GET',
            headers: { accept: 'application/json', 'x-subscription-token': apiKey },
            signal: controller.signal
          })
          const json = await readJson(response, 'web-search brave')
          const items = Array.isArray(json?.web?.results) ? json.web.results : []
          const results = items.slice(0, maxResults).map((item) => ({
            title: String(item.title ?? ''),
            url: String(item.url ?? ''),
            snippet: String(item.description ?? '')
          }))
          return { query, provider, results }
        }
        if (provider === 'searxng') {
          const endpoint = trimBase(context?.config?.endpoint ?? '') || 'https://searx.be'
          const url = new URL(`${endpoint}/search`)
          url.searchParams.set('q', query)
          url.searchParams.set('format', 'json')
          if (language !== undefined) url.searchParams.set('language', language)
          const response = await (context?.fetch ?? fetch)(url.toString(), {
            method: 'GET',
            headers: { accept: 'application/json', ...(apiKey !== '' ? { authorization: `Bearer ${apiKey}` } : {}) },
            signal: controller.signal
          })
          const json = await readJson(response, 'web-search searxng')
          const items = Array.isArray(json.results) ? json.results : []
          const results = items.slice(0, maxResults).map((item) => ({
            title: String(item.title ?? ''),
            url: String(item.url ?? ''),
            snippet: String(item.content ?? item.snippet ?? '')
          }))
          return { query, provider, results }
        }
        throw new Error(`unsupported web-search provider ${provider}`)
      } finally {
        clearTimeout(timer)
      }
    }
  }
}
