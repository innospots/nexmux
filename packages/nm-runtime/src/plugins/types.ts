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
  scopes?: string[]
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
}

export interface PluginContext {
  pluginId: string
  pluginVersion: string
  instanceKey: string
  config: Record<string, unknown>
  secrets: Record<string, string>
  /** Parsed YAML/JSON documents declared in manifest `data` patterns. */
  data: Record<string, unknown[]>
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
  tools?(context: PluginContext): Promise<PluginToolDefinition[]> | PluginToolDefinition[]
}

export type PluginToolInvokeContext = PluginContext
