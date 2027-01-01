export interface JsonSchema {
  type?: string | string[]
  properties?: Record<string, JsonSchema>
  required?: string[]
  items?: JsonSchema
  enum?: unknown[]
  default?: unknown
  format?: string
  writeOnly?: boolean
  additionalProperties?: boolean | JsonSchema
  minimum?: number
  maximum?: number
  minLength?: number
  maxLength?: number
  pattern?: string
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
  description?: string
  title?: string
  [key: string]: unknown
}

export interface PluginOAuthConfig {
  authorizeUrl?: string
  tokenUrl?: string
  deviceAuthorizeUrl?: string
  deviceTokenUrl?: string
  refreshUrl?: string
  revokeUrl?: string
  redirectUri?: string
  clientId?: string
  scopes?: string[]
  pkce?: boolean
}

export interface PluginAuthManifest {
  methods?: string[]
  oauth?: PluginOAuthConfig
  apiKey?: {
    headerName?: string
    description?: string
  }
}

export interface PluginManifest {
  schemaVersion?: string
  id: string
  name: string
  version: string
  description?: string
  kind?: 'provider' | 'tools' | 'general' | string
  entry?: string
  capabilities?: string[]
  configSchema?: JsonSchema
  setupSchema?: JsonSchema
  auth?: PluginAuthManifest
  functions?: string[]
  /** Data files loaded from the plugin directory and exposed in `PluginContext.data[key]`. */
  data?: Record<string, string>
}

export interface ProviderTemplateSeed {
  code: string
  name: string
  icon?: string
  category?: 'vendor' | 'cloud' | 'relay' | 'local'
  description?: string
  baseUrl: string
  protocol: string
  providerType?: string
  capabilities?: string[]
  models?: string[]
  vendorKey?: string
  endpoints?: Record<string, unknown>
  links?: Record<string, unknown>
  i18n?: Record<string, { name?: string; description?: string }>
  source?: string
  /** Optional provider adapter id (plugin adapter or built-in protocol) used at runtime. */
  adapterId?: string
}

export interface PluginContext {
  pluginId: string
  pluginVersion: string
  instanceKey: string
  config: Record<string, unknown>
  secrets: Record<string, string>
  /** Parsed YAML/JSON documents declared in manifest `data` patterns. */
  data: Record<string, unknown[]>
  /** Safe outbound fetch (SSRF guard + optional host allowlist). Falls back to global fetch when unavailable. */
  fetch?: typeof fetch
  logger: {
    info(message: string, meta?: Record<string, unknown>): void
    warn(message: string, meta?: Record<string, unknown>): void
    error(message: string, meta?: Record<string, unknown>): void
  }
}

export interface PluginToolDefinition {
  name: string
  description?: string
  inputSchema?: JsonSchema
  outputSchema?: JsonSchema
  handler: (args: Record<string, unknown>, context: PluginContext) => Promise<unknown> | unknown
}

export interface PluginToolDescriptor {
  name: string
  qualifiedName: string
  description: string
  inputSchema: JsonSchema
  outputSchema?: JsonSchema
  pluginId: string
  pluginName: string
  pluginVersion: string
}

export interface PluginPromptSkillDefinition {
  name: string
  title?: string
  description?: string
  template?: string
  render?: (input: Record<string, unknown>, context: PluginContext) => Promise<string> | string
  inputSchema?: JsonSchema
  variablesSchema?: JsonSchema
  models?: string[]
  tools?: string[]
}

export interface PluginPromptSkillDescriptor {
  name: string
  qualifiedName: string
  title: string
  description: string
  inputSchema: JsonSchema
  models: string[]
  tools: string[]
  pluginId: string
  pluginName: string
  pluginVersion: string
  kind: 'promptSkill'
}

export interface PluginSetupInput {
  config?: Record<string, unknown>
  secrets?: Record<string, string>
  options?: Record<string, unknown>
  actorId?: string
}

export interface PluginAuthorizeInput {
  method?: string
  apiKey?: string
  clientId?: string
  clientSecret?: string
  code?: string
  redirectUri?: string
  actorId?: string
  account?: string
  [key: string]: unknown
}

export type PluginAdapterUpstreamProtocol = 'openai-chat' | 'openai-responses' | 'anthropic-messages' | 'gemini'

export interface PluginProviderAdapterRequest {
  /** Adapter lookup key (provider adapterId or protocol). */
  protocol: string
  /** Gateway operation such as chat.completions, responses, messages or embeddings. */
  operation: string
  provider: {
    code?: string
    name?: string
    protocol: string
    baseUrl: string
    advanced?: Record<string, unknown>
  }
  credential: { secret: string }
  upstreamProtocol: PluginAdapterUpstreamProtocol
  request: {
    url: string
    headers: Record<string, string>
    body: Record<string, unknown>
  }
}

export interface PluginProviderAdapterPatch {
  url?: string
  headers?: Record<string, string>
  /** Header names to remove from the default request (case-insensitive). */
  removeHeaders?: string[]
  query?: Record<string, string>
  body?: Record<string, unknown>
}

/** Standard provider adapter contract exported by plugin `adapters(context)` functions. */
export interface PluginProviderAdapter {
  id: string
  /** Provider adapter keys/protocols matched by this adapter (case-insensitive). */
  protocols: string[]
  /** Built-in wire protocol used to serialize/parse requests after `prepareRequest` (default openai-chat). */
  upstreamProtocol?: PluginAdapterUpstreamProtocol
  prepareRequest?(
    input: PluginProviderAdapterRequest,
    context: PluginContext
  ): Promise<PluginProviderAdapterPatch | void> | PluginProviderAdapterPatch | void
}

export interface PluginProviderAdapterDescriptor {
  pluginId: string
  id: string
  qualifiedId: string
  protocols: string[]
  upstreamProtocol: PluginAdapterUpstreamProtocol
  active: boolean
}

export type PluginHookKind = 'monitor' | 'middleware'

export interface PluginHookDefinition {
  kind: PluginHookKind
  event: string
  name?: string
  priority?: number
  handler: (input: Record<string, unknown>, context: PluginContext) => Promise<unknown> | unknown
}

export interface PluginHookDescriptor {
  pluginId: string
  kind: PluginHookKind
  event: string
  name: string
  priority: number
}

export interface PluginHookResult {
  pluginId: string
  kind: PluginHookKind
  event: string
  name: string
  ok: boolean
  result?: unknown
  error?: string
  durationMs: number
}

export interface PluginHookStats {
  pluginId: string
  hook: string
  invocations: number
  failures: number
  timeouts: number
  rejections: number
  consecutiveFailures: number
  circuitOpen: boolean
  circuitOpenUntil: string | null
  openedAt: string | null
  lastError: string | null
  lastDurationMs: number | null
}

export interface PluginModule {
  setup?(
    context: PluginContext,
    input: { config: Record<string, unknown>; secrets: Record<string, string>; options?: Record<string, unknown> }
  ): Promise<{ config?: Record<string, unknown>; secrets?: Record<string, string>; message?: string } | void> | { config?: Record<string, unknown>; secrets?: Record<string, string>; message?: string } | void
  authorize?(
    context: PluginContext,
    input: PluginAuthorizeInput
  ): Promise<{ auth: Record<string, unknown>; secrets?: Record<string, string> } | void> | { auth: Record<string, unknown>; secrets?: Record<string, string> } | void
  diagnostics?(context: PluginContext): Promise<Record<string, unknown>> | Record<string, unknown>
  providerTemplates?(context: PluginContext): Promise<ProviderTemplateSeed[]> | ProviderTemplateSeed[]
  adapters?(context: PluginContext): Promise<PluginProviderAdapter[]> | PluginProviderAdapter[]
  tools?(context: PluginContext): Promise<PluginToolDefinition[]> | PluginToolDefinition[]
  promptSkills?(context: PluginContext): Promise<PluginPromptSkillDefinition[]> | PluginPromptSkillDefinition[]
  hooks?(context: PluginContext): Promise<PluginHookDefinition[]> | PluginHookDefinition[]
}

export type PluginToolInvokeContext = PluginContext
