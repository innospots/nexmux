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
catalog (`catalog/providers.json` and `catalog/provider-models/*.json`) and can be
extended or replaced without touching plugin code.
