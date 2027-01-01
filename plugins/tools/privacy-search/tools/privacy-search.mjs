function clampInt(value, fallback, min, max) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

function trimBase(url) {
  return String(url ?? '').replace(/\/+$/, '')
}

/** One tool per file: privacy_search backed by SearXNG or DuckDuckGo instant answers. */
export function privacySearchTool(context) {
  return {
    name: 'privacy_search',
    description: 'Search the web through privacy-friendly backends (SearXNG or DuckDuckGo).',
    inputSchema: {
      type: 'object',
      required: ['query'],
      additionalProperties: false,
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 512 },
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
      const provider = String(context?.config?.provider ?? 'searxng').toLowerCase()
      const query = String(args.query ?? '').trim()
      const maxResults = clampInt(args.maxResults ?? context?.config?.maxResults, 5, 1, 20)
      const language = typeof args.language === 'string' && args.language !== '' ? args.language : undefined
      const timeoutMs = clampInt(context?.config?.timeoutMs, 8000, 100, 60000)
      const apiKey = typeof context?.secrets?.apiKey === 'string' ? context.secrets.apiKey : ''
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      timer.unref?.()
      try {
        if (provider === 'searxng') {
          const endpoint = trimBase(context?.config?.endpoint ?? '') || 'https://searx.be'
          const url = new URL(`${endpoint}/search`)
          url.searchParams.set('q', query)
          url.searchParams.set('format', 'json')
          if (language !== undefined) url.searchParams.set('language', language)
          const response = await (context?.fetch ?? fetch)(url.toString(), {
            method: 'GET',
            headers: {
              accept: 'application/json',
              ...(apiKey !== '' ? { 'x-api-key': apiKey, authorization: `Bearer ${apiKey}` } : {})
            },
            signal: controller.signal
          })
          if (!response || !response.ok) throw new Error(`privacy-search searxng upstream returned HTTP ${response?.status ?? 0}`)
          const json = await response.json()
          const items = Array.isArray(json.results) ? json.results : []
          const results = items.slice(0, maxResults).map((item) => ({
            title: String(item.title ?? ''),
            url: String(item.url ?? ''),
            snippet: String(item.content ?? item.snippet ?? '')
          }))
          return { query, provider, results }
        }
        if (provider === 'duckduckgo') {
          const endpoint = String(context?.config?.endpoint ?? '') || 'https://api.duckduckgo.com/'
          const url = new URL(endpoint)
          url.searchParams.set('q', query)
          url.searchParams.set('format', 'json')
          url.searchParams.set('no_html', '1')
          url.searchParams.set('skip_disambig', '1')
          const response = await (context?.fetch ?? fetch)(url.toString(), { method: 'GET', headers: { accept: 'application/json' }, signal: controller.signal })
          if (!response || !response.ok) throw new Error(`privacy-search duckduckgo upstream returned HTTP ${response?.status ?? 0}`)
          const json = await response.json()
          const results = []
          if (typeof json.AbstractText === 'string' && json.AbstractText !== '') {
            results.push({
              title: String(json.Heading ?? query),
              url: String(json.AbstractURL ?? ''),
              snippet: json.AbstractText
            })
          }
          const topics = Array.isArray(json.RelatedTopics) ? json.RelatedTopics : []
          const flat = []
          for (const topic of topics) {
            if (topic && Array.isArray(topic.Topics)) flat.push(...topic.Topics)
            else if (topic) flat.push(topic)
          }
          for (const topic of flat) {
            if (results.length >= maxResults) break
            if (typeof topic.Text !== 'string' || typeof topic.FirstURL !== 'string') continue
            results.push({ title: topic.Text.split(' - ')[0] ?? topic.Text, url: topic.FirstURL, snippet: topic.Text })
          }
          return { query, provider, results: results.slice(0, maxResults) }
        }
        throw new Error(`unsupported privacy-search provider ${provider}`)
      } finally {
        clearTimeout(timer)
      }
    }
  }
}
