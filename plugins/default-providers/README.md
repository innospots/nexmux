# default-providers plugin

Provider templates are externally definable YAML documents under
`plugins/default-providers/providers/*.yaml`. The plugin manifest declares:

```yaml
data:
  providers: ./providers/*.yaml
```

The plugin host parses every matching YAML file and exposes the documents via
`context.data.providers`; `plugin.mjs` only maps those entries to the standard
`ProviderTemplate` shape. Add or edit a YAML file to add a provider, then refresh
the plugin lock before starting:

```bash
pnpm plugins:lock
```

Provider YAML schema (`schemaVersion: '1.0'`):

```yaml
schemaVersion: '1.0'
providers:
  - code: deepseek          # unique provider template code / default provider code
    vendorKey: deepseek     # vendor grouping key
    name: DeepSeek
    icon: brain
    category: vendor        # vendor | cloud | relay | local
    providerType: COMMERCIAL
    protocol: openai-chat   # openai-chat | openai-responses | anthropic-messages | gemini
    baseUrl: https://api.deepseek.com
    description: ...
    capabilities: [text, tools]
    models: [deepseek-chat]
    endpoints:              # optional external endpoint metadata
      openai:
        endpoints:
          chat: https://api.deepseek.com/chat/completions
    links:                  # optional external platform / API key links
      platform: https://platform.deepseek.com/
      api_keys: https://platform.deepseek.com/api_keys
    i18n:                   # optional localized name/description
      zh: { name: DeepSeek, description: ... }
      en: { name: DeepSeek, description: ... }
    source: octafuse
```

Initial catalog data in `providers/*.yaml` is derived from the OctaFuse provider
catalog (`catalog/providers.json` and `catalog/provider-models/*.json`) and
supplemented with supported providers from the legacy pi-ai reference catalog
(Baseten, Cloudflare AI Gateway, Cloudflare Workers AI, GitHub Copilot). It can
be extended or replaced without touching plugin code.

## Provider adapters (`adapters`)

Providers that need a special protocol or authentication can reference a plugin
adapter through `adapterId` in their YAML entry. When a template is used to create
a provider, `adapterId` is stored in the provider's `advanced.adapterId`; the
runtime resolves it on every request and never silently falls back to a built-in
protocol if the plugin is disabled or uninstalled.

```yaml
providers:
  - code: azure
    protocol: openai-chat      # built-in wire protocol used for parsing/serialization
    adapterId: azure-openai    # plugin adapter id (see adapters() in plugin.mjs)
```

`plugin.mjs` exports the standard `adapters(context)` function:

```js
export function adapters(context) {
  return [
    {
      id: 'azure-openai',
      protocols: ['azure-openai'],   // adapter lookup keys (case-insensitive)
      upstreamProtocol: 'openai-chat', // openai-chat | openai-responses | anthropic-messages | gemini
      prepareRequest(input) {
        // input: { protocol, operation, provider, credential, upstreamProtocol, request: { url, headers, body } }
        // return optional patch: { url?, headers?, removeHeaders?, query?, body? }
        return { headers: { 'api-key': input.credential.secret } }
      }
    }
  ]
}
```

Hooks run with a 5 second timeout and validated output; failures surface as
upstream adapter errors without affecting other providers. Providers whose
adapter is missing are reported by `GET /api/d/provider-diagnostics`.
