import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parse as parseYaml } from 'yaml'
import type { PluginInstanceService } from '@nexmux/nm-core'
import { computePluginDigest } from './digest.js'
import { applySchemaDefaults, extractSchemaSecrets, validateJsonSchema } from './schema.js'
import type {
  JsonSchema,
  PluginAuthManifest,
  PluginAuthorizeInput,
  PluginContext,
  PluginManifest,
  PluginModule,
  PluginSetupInput,
  PluginToolDefinition,
  PluginToolDescriptor
} from './types.js'
import type { ProviderTemplateSeed } from './types.js'

export class PluginHostError extends Error {
  readonly code: string
  readonly fields?: Array<{ field: string; message: string }>

  constructor(code: string, message: string, fields?: Array<{ field: string; message: string }>) {
    super(message)
    this.name = 'PluginHostError'
    this.code = code
    this.fields = fields
  }
}

export interface PluginLockEntry {
  id: string
  version: string
  digest: string
}

export interface PluginLockFile {
  schemaVersion?: string
  plugins: PluginLockEntry[]
}

export interface PluginHostOptions {
  pluginsDir?: string
  lockFile?: string
  verifyLock?: boolean
  instanceService?: PluginInstanceService
  instanceKey?: string
  oauthFetcher?: typeof fetch
  logger?: { info?: (message: string) => void; warn?: (message: string) => void; error?: (message: string) => void }
  env?: NodeJS.ProcessEnv
  now?: () => Date
}

export interface PluginListDescriptor {
  id: string
  name: string
  version: string
  description: string | null
  kind: string
  capabilities: string[]
  digest: string
  status: string
  error: string | null
  authMethods: string[]
  tools: number
  providerTemplates: number
  config: Record<string, unknown>
  secretKeys: string[]
  auth: Record<string, unknown> | null
  lastError: string | null
  installedAt: string | null
  configuredAt: string | null
  authorizedAt: string | null
}

export interface PluginSetupSchemaView {
  id: string
  configSchema: JsonSchema | undefined
  setupSchema: JsonSchema | undefined
  auth: PluginAuthManifest | undefined
}

interface LoadedPlugin {
  manifest: PluginManifest
  dir: string
  entry: string
  digest: string
  module: PluginModule | null
  config: Record<string, unknown>
  secrets: Record<string, string>
  status: string
  error: string | null
  authMethod?: string
  data: Record<string, unknown[]>
  tools: PluginToolDefinition[]
  templates: ProviderTemplateSeed[]
}

const SENSITIVE_KEY = /token|secret|password|api[-_]?key|authorization/i

function redactValue(value: unknown, secretValues: ReadonlySet<string>): unknown {
  if (typeof value === 'string') {
    if (secretValues.has(value)) return '[REDACTED]'
    return value
  }
  if (Array.isArray(value)) return value.map((item) => redactValue(item, secretValues))
  if (value !== null && typeof value === 'object') {
    const result: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY.test(key) && typeof item === 'string') {
        result[key] = '[REDACTED]'
      } else {
        result[key] = redactValue(item, secretValues)
      }
    }
    return result
  }
  return value
}

function normalizeModule(imported: Record<string, unknown>): PluginModule {
  const defaultExport = imported.default !== null && typeof imported.default === 'object'
    ? (imported.default as Record<string, unknown>)
    : undefined
  const pick = <K extends keyof PluginModule>(key: K): PluginModule[K] | undefined => {
    const fromDefault = defaultExport?.[key]
    if (typeof fromDefault === 'function') return (fromDefault as Function).bind(defaultExport) as PluginModule[K]
    const named = imported[key]
    if (typeof named === 'function') return (named as Function) as PluginModule[K]
    return undefined
  }
  const module: PluginModule = {}
  const setup = pick('setup')
  if (setup !== undefined) module.setup = setup
  const authorize = pick('authorize')
  if (authorize !== undefined) module.authorize = authorize
  const diagnostics = pick('diagnostics')
  if (diagnostics !== undefined) module.diagnostics = diagnostics
  const providerTemplates = pick('providerTemplates')
  if (providerTemplates !== undefined) module.providerTemplates = providerTemplates
  const tools = pick('tools')
  if (tools !== undefined) module.tools = tools
  return module
}

/** Loads function plugins from `plugins/*` with manifest validation, lock verification and tool/provider registries. */
export class PluginHost {
  private entries: LoadedPlugin[] = []
  private readonly toolMap = new Map<string, { entry: LoadedPlugin; tool: PluginToolDefinition }>()
  private readonly instanceKey: string
  private readonly now: () => Date
  private lockPlugins: Map<string, PluginLockEntry> | undefined
  private lockError: string | undefined
  private loaded = false

  constructor(private readonly options: PluginHostOptions = {}) {
    this.instanceKey = options.instanceKey ?? 'default'
    this.now = options.now ?? (() => new Date())
  }

  get isLoaded(): boolean {
    return this.loaded
  }

  async load(): Promise<void> {
    this.entries = []
    this.toolMap.clear()
    this.loaded = true
    this.lockError = undefined
    const pluginsDir = this.options.pluginsDir
    if (pluginsDir === undefined || pluginsDir.trim() === '') return
    const root = resolve(pluginsDir)
    const directories = await readdir(root, { withFileTypes: true }).catch(() => [])
    if (directories.length === 0) return
    await this.loadLock(root)
    for (const directory of directories.filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
      const dir = join(root, directory.name)
      const manifestPath = join(dir, 'manifest.yaml')
      let manifest: PluginManifest
      try {
        const text = await readFile(manifestPath, 'utf8')
        manifest = parseYaml(text) as PluginManifest
        this.validateManifest(manifest)
      } catch (error) {
        this.entries.push({
          manifest: {
            id: directory.name,
            name: directory.name,
            version: '0.0.0'
          },
          dir,
          entry: join(dir, 'plugin.mjs'),
          digest: '',
          module: null,
          config: {},
          secrets: {},
          status: 'ERROR',
          error: error instanceof Error ? error.message : String(error),
          data: {},
          tools: [],
          templates: []
        })
        continue
      }
      const entryPath = resolve(dir, manifest.entry ?? './plugin.mjs')
      const digest = await computePluginDigest(dir)
      const entry: LoadedPlugin = {
        manifest,
        dir,
        entry: entryPath,
        digest,
        module: null,
        config: {},
        secrets: {},
        status: 'LOADED',
        error: null,
        data: {},
        tools: [],
        templates: []
      }
      this.entries.push(entry)
      const lockProblem = this.verifyLockEntry(manifest.id, manifest.version, digest)
      if (lockProblem !== null) {
        entry.status = 'ERROR'
        entry.error = lockProblem
        continue
      }
      try {
        const imported = (await import(pathToFileURL(entryPath).href)) as Record<string, unknown>
        entry.module = normalizeModule(imported)
        entry.data = await this.loadDataFiles(entry)
        await this.hydrateEntry(entry)
        await this.refreshEntryCapabilities(entry)
      } catch (error) {
        entry.status = 'ERROR'
        entry.error = error instanceof Error ? error.message : String(error)
      }
    }
  }

  list(): PluginListDescriptor[] {
    return this.entries.map((entry) => {
      const config = entry.config
      return {
        id: entry.manifest.id,
        name: entry.manifest.name,
        version: entry.manifest.version,
        description: entry.manifest.description ?? null,
        kind: entry.manifest.kind ?? 'general',
        capabilities: entry.manifest.capabilities ?? [],
        digest: entry.digest,
        status: entry.status,
        error: entry.error,
        authMethods: entry.manifest.auth?.methods ?? [],
        tools: entry.tools.length,
        providerTemplates: entry.templates.length,
        config,
        secretKeys: Object.keys(entry.secrets),
        auth: this.authSummary(entry),
        lastError: entry.error,
        installedAt: null,
        configuredAt: null,
        authorizedAt: null
      }
    })
  }

  setupSchemas(): PluginSetupSchemaView[] {
    return this.entries.map((entry) => ({
      id: entry.manifest.id,
      configSchema: entry.manifest.configSchema,
      setupSchema: entry.manifest.setupSchema,
      auth: entry.manifest.auth
    }))
  }

  providerTemplates(): Array<ProviderTemplateSeed & { pluginId: string }> {
    const result: Array<ProviderTemplateSeed & { pluginId: string }> = []
    for (const entry of this.entries) {
      if (entry.status === 'DISABLED' || entry.status === 'ERROR' || entry.module === null) continue
      for (const template of entry.templates) {
        result.push({ ...template, pluginId: entry.manifest.id })
      }
    }
    return result
  }

  tools(): PluginToolDescriptor[] {
    const descriptors: PluginToolDescriptor[] = []
    for (const entry of this.entries) {
      if (entry.status === 'DISABLED' || entry.status === 'ERROR' || entry.module === null) continue
      for (const tool of entry.tools) {
        descriptors.push({
          name: tool.name,
          qualifiedName: `${entry.manifest.id}:${tool.name}`,
          description: tool.description ?? '',
          inputSchema: tool.inputSchema ?? { type: 'object' },
          ...(tool.outputSchema !== undefined ? { outputSchema: tool.outputSchema } : {}),
          pluginId: entry.manifest.id,
          pluginName: entry.manifest.name,
          pluginVersion: entry.manifest.version
        })
      }
    }
    return descriptors
  }

  async invokeTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    const target = this.toolMap.get(name)
    if (target === undefined) {
      throw new PluginHostError('PLUGIN_TOOL_NOT_FOUND', `Tool not found: ${name}`)
    }
    const { entry, tool } = target
    const errors = validateJsonSchema(tool.inputSchema, args)
    if (errors.length > 0) {
      throw new PluginHostError(
        'PLUGIN_VALIDATION',
        `Invalid tool input for ${tool.name}`,
        errors.map((error) => ({ field: error.path, message: error.message }))
      )
    }
    const result = await tool.handler(args, this.contextOf(entry))
    if (tool.outputSchema !== undefined) {
      const outputErrors = validateJsonSchema(tool.outputSchema, result)
      if (outputErrors.length > 0) {
        throw new PluginHostError(
          'PLUGIN_OUTPUT_INVALID',
          `Tool ${tool.name} returned an invalid result`,
          outputErrors.map((error) => ({ field: error.path, message: error.message }))
        )
      }
    }
    return result
  }

  async setup(pluginId: string, input: PluginSetupInput): Promise<PluginListDescriptor> {
    const entry = this.requireEntry(pluginId)
    if (entry.error !== null && entry.module === null) {
      throw new PluginHostError('PLUGIN_UNAVAILABLE', entry.error)
    }
    const schema = entry.manifest.setupSchema ?? entry.manifest.configSchema
    const inputConfig = input.config ?? {}
    const inputSecrets = input.secrets ?? {}
    const defaultsApplied = applySchemaDefaults(schema, inputConfig)
    const validationInput = { ...defaultsApplied, ...inputSecrets }
    const errors = validateJsonSchema(schema, validationInput)
    if (errors.length > 0) {
      throw new PluginHostError(
        'PLUGIN_VALIDATION',
        `Invalid setup input for plugin ${pluginId}`,
        errors.map((error) => ({ field: error.path, message: error.message }))
      )
    }
    const extracted = extractSchemaSecrets(schema, validationInput)
    let config = extracted.config
    let secrets = { ...extracted.secrets, ...inputSecrets }
    if (entry.module?.setup !== undefined) {
      const outcome = await entry.module.setup(this.contextOf(entry), {
        config,
        secrets,
        ...(input.options !== undefined ? { options: input.options } : {})
      })
      if (outcome !== undefined) {
        config = { ...config, ...(outcome.config ?? {}) }
        secrets = { ...secrets, ...(outcome.secrets ?? {}) }
      }
    }
    if (this.options.instanceService !== undefined) {
      await this.options.instanceService.setup(pluginId, {
        config,
        secrets,
        ...(input.actorId !== undefined ? { actorId: input.actorId } : {}),
        instanceKey: this.instanceKey
      })
    }
    entry.config = config
    entry.secrets = secrets
    if (entry.status !== 'ERROR') entry.status = 'CONFIGURED'
    await this.refreshCapabilityLists(entry)
    return this.describe(entry)
  }

  async authorize(pluginId: string, input: PluginAuthorizeInput = {}): Promise<PluginListDescriptor> {
    const entry = this.requireEntry(pluginId)
    if (entry.module === null) throw new PluginHostError('PLUGIN_UNAVAILABLE', entry.error ?? 'plugin module unavailable')
    const methods = entry.manifest.auth?.methods ?? (entry.module.authorize !== undefined ? ['apiKey', 'oauth2'] : [])
    const method = typeof input.method === 'string' && input.method !== '' ? input.method : methods[0] ?? 'apiKey'
    if (!methods.includes(method)) {
      throw new PluginHostError('PLUGIN_AUTH_UNSUPPORTED', `Method ${method} is not supported by plugin ${pluginId}`)
    }
    let result: { auth: Record<string, unknown>; secrets?: Record<string, string> } | undefined
    if (entry.module.authorize !== undefined) {
      const outcome = await entry.module.authorize(this.contextOf(entry), { ...input, method })
      if (outcome !== undefined) result = { auth: outcome.auth, ...(outcome.secrets !== undefined ? { secrets: outcome.secrets } : {}) }
    }
    if (result === undefined) {
      result = method === 'apiKey'
        ? this.defaultApiKeyAuth(entry, input)
        : await this.defaultOAuthAuth(entry, input)
    }
    if (this.options.instanceService !== undefined) {
      await this.options.instanceService.authorize(pluginId, {
        auth: result.auth,
        ...(result.secrets !== undefined ? { secrets: result.secrets } : {}),
        ...(typeof input.actorId === 'string' ? { actorId: input.actorId } : {}),
        instanceKey: this.instanceKey
      })
    }
    entry.secrets = { ...entry.secrets, ...(result.secrets ?? {}) }
    entry.authMethod = method
    if (entry.status !== 'ERROR') entry.status = 'AUTHORIZED'
    await this.refreshCapabilityLists(entry)
    return this.describe(entry)
  }

  async setStatus(pluginId: string, status: 'ENABLED' | 'DISABLED', actorId?: string): Promise<PluginListDescriptor> {
    const entry = this.requireEntry(pluginId)
    if (this.options.instanceService !== undefined) {
      await this.options.instanceService.setStatus(pluginId, status, {
        ...(actorId !== undefined ? { actorId } : {}),
        instanceKey: this.instanceKey
      })
    }
    if (entry.error === null) entry.status = status
    return this.describe(entry)
  }

  async diagnostics(pluginId?: string): Promise<Record<string, unknown>> {
    const entries = pluginId === undefined ? this.entries : [this.requireEntry(pluginId)]
    const list: Array<Record<string, unknown>> = []
    for (const entry of entries) {
      const instance = this.options.instanceService !== undefined
        ? await this.options.instanceService.get(entry.manifest.id, this.instanceKey).catch(() => null)
        : null
      let moduleDiagnostics: unknown = null
      if (entry.module?.diagnostics !== undefined && entry.module !== null) {
        try {
          moduleDiagnostics = await entry.module.diagnostics(this.contextOf(entry))
        } catch (error) {
          moduleDiagnostics = { error: error instanceof Error ? error.message : String(error) }
        }
      }
      const secretValues = new Set(Object.values(entry.secrets))
      list.push({
        id: entry.manifest.id,
        name: entry.manifest.name,
        version: entry.manifest.version,
        kind: entry.manifest.kind ?? 'general',
        digest: entry.digest,
        status: instance?.status ?? entry.status,
        error: entry.error ?? instance?.lastError ?? null,
        lock: {
          verified: this.lockPlugins?.get(entry.manifest.id)?.digest === entry.digest,
          ...(this.lockError !== undefined ? { error: this.lockError } : {})
        },
        instance,
        tools: entry.tools.map((tool) => tool.name),
        providerTemplates: entry.templates.map((template) => template.code),
        diagnostics: redactValue(moduleDiagnostics, secretValues)
      })
    }
    return {
      pluginsDir: this.options.pluginsDir ?? null,
      verifyLock: this.options.verifyLock !== false,
      ...(this.lockError !== undefined ? { lockError: this.lockError } : {}),
      plugins: list
    }
  }

  private async loadLock(root: string): Promise<void> {
    this.lockPlugins = undefined
    this.lockError = undefined
    if (this.options.verifyLock === false) return
    const lockFile = this.options.lockFile ?? join(root, 'plugins.lock.yaml')
    try {
      const text = await readFile(lockFile, 'utf8')
      const parsed = parseYaml(text) as PluginLockFile
      this.lockPlugins = new Map((parsed.plugins ?? []).map((item) => [item.id, item]))
    } catch {
      this.lockError = `plugin lock file not found: ${lockFile}`
    }
  }

  private verifyLockEntry(id: string, version: string, digest: string): string | null {
    if (this.options.verifyLock === false) return null
    if (this.lockError !== undefined) return this.lockError
    const locked = this.lockPlugins?.get(id)
    if (locked === undefined) return `plugin ${id} is not present in plugins.lock.yaml`
    if (locked.version !== version) return `plugin ${id} version ${version} does not match lock ${locked.version}`
    if (locked.digest !== digest) return `plugin ${id} digest mismatch (lock ${locked.digest})`
    return null
  }

  private async hydrateEntry(entry: LoadedPlugin): Promise<void> {
    if (this.options.instanceService === undefined) return
    const instance = await this.options.instanceService.ensureInstalled({
      pluginId: entry.manifest.id,
      pluginVersion: entry.manifest.version,
      artifactDigest: entry.digest,
      displayName: entry.manifest.name,
      instanceKey: this.instanceKey
    })
    entry.config = instance.config
    entry.secrets = await this.options.instanceService.resolveSecrets(entry.manifest.id, this.instanceKey)
    entry.status = instance.status === 'INSTALLED' ? 'LOADED' : instance.status
  }

  private async refreshEntryCapabilities(entry: LoadedPlugin): Promise<void> {
    await this.refreshCapabilityLists(entry)
  }

  private async refreshCapabilityLists(entry: LoadedPlugin): Promise<void> {
    entry.tools = []
    entry.templates = []
    if (entry.module === null) return
    const context = this.contextOf(entry)
    if (entry.module.providerTemplates !== undefined) {
      const templates = await entry.module.providerTemplates(context)
      entry.templates = (templates ?? []).filter((template) => template && typeof template.code === 'string' && typeof template.baseUrl === 'string' && typeof template.protocol === 'string')
    }
    if (entry.module.tools !== undefined) {
      const tools = await entry.module.tools(context)
      entry.tools = (tools ?? []).filter((tool) => tool && typeof tool.name === 'string' && typeof tool.handler === 'function')
    }
    for (const tool of entry.tools) {
      const qualified = `${entry.manifest.id}:${tool.name}`
      this.toolMap.set(qualified, { entry, tool })
      if (!this.toolMap.has(tool.name)) this.toolMap.set(tool.name, { entry, tool })
    }
  }

  private describe(entry: LoadedPlugin): PluginListDescriptor {
    return {
      id: entry.manifest.id,
      name: entry.manifest.name,
      version: entry.manifest.version,
      description: entry.manifest.description ?? null,
      kind: entry.manifest.kind ?? 'general',
      capabilities: entry.manifest.capabilities ?? [],
      digest: entry.digest,
      status: entry.status,
      error: entry.error,
      authMethods: entry.manifest.auth?.methods ?? [],
      tools: entry.tools.length,
      providerTemplates: entry.templates.length,
      config: entry.config,
      secretKeys: Object.keys(entry.secrets),
      auth: this.authSummary(entry),
      lastError: entry.error,
      installedAt: null,
      configuredAt: null,
      authorizedAt: null
    }
  }

  private authSummary(entry: LoadedPlugin): Record<string, unknown> | null {
    if (entry.status !== 'AUTHORIZED' && entry.authMethod === undefined) return null
    const methods = entry.manifest.auth?.methods ?? []
    if (methods.length === 0 && entry.authMethod === undefined) return null
    return {
      method: entry.authMethod ?? methods[0],
      secretKeys: Object.keys(entry.secrets),
      authorized: entry.status === 'AUTHORIZED'
    }
  }

  private defaultApiKeyAuth(entry: LoadedPlugin, input: PluginAuthorizeInput): { auth: Record<string, unknown>; secrets: Record<string, string> } {
    const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
    if (apiKey === '') {
      throw new PluginHostError('PLUGIN_AUTH_INVALID', 'apiKey is required')
    }
    return {
      auth: {
        method: 'apiKey',
        authorizedAt: this.now().toISOString(),
        hint: apiKey.length > 4 ? `****${apiKey.slice(-4)}` : '****',
        headerName: entry.manifest.auth?.apiKey?.headerName ?? 'Authorization'
      },
      secrets: { apiKey }
    }
  }

  private async defaultOAuthAuth(entry: LoadedPlugin, input: PluginAuthorizeInput): Promise<{ auth: Record<string, unknown>; secrets: Record<string, string> }> {
    const tokenUrl = entry.manifest.auth?.oauth?.tokenUrl
    if (tokenUrl === undefined || tokenUrl === '') {
      throw new PluginHostError('PLUGIN_AUTH_UNSUPPORTED', `plugin ${entry.manifest.id} does not configure an OAuth tokenUrl`)
    }
    const fetcher = this.options.oauthFetcher ?? fetch
    const clientId = typeof input.clientId === 'string' ? input.clientId : typeof entry.config.clientId === 'string' ? entry.config.clientId : ''
    const clientSecret = typeof input.clientSecret === 'string' ? input.clientSecret : (entry.secrets.clientSecret ?? '')
    const params = new URLSearchParams()
    if (typeof input.code === 'string' && input.code !== '') {
      params.set('grant_type', 'authorization_code')
      params.set('code', input.code)
      if (typeof input.redirectUri === 'string') params.set('redirect_uri', input.redirectUri)
    } else {
      params.set('grant_type', 'client_credentials')
    }
    if (clientId !== '') params.set('client_id', clientId)
    if (clientSecret !== '') params.set('client_secret', clientSecret)
    const scopes = entry.manifest.auth?.oauth?.scopes ?? []
    if (scopes.length > 0) params.set('scope', scopes.join(' '))
    const response = await fetcher(tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: params.toString()
    })
    const json = (await response.json().catch(() => ({}))) as Record<string, unknown>
    if (!response.ok || typeof json.access_token !== 'string') {
      throw new PluginHostError('PLUGIN_AUTH_FAILED', `OAuth token exchange failed with HTTP ${response.status}`)
    }
    const expiresAt = typeof json.expires_in === 'number' ? new Date(this.now().getTime() + json.expires_in * 1000).toISOString() : null
    const secrets: Record<string, string> = { accessToken: json.access_token }
    if (typeof json.refresh_token === 'string') secrets.refreshToken = json.refresh_token
    if (clientSecret !== '') secrets.clientSecret = clientSecret
    return {
      auth: {
        method: 'oauth2',
        tokenType: typeof json.token_type === 'string' ? json.token_type : 'Bearer',
        authorizedAt: this.now().toISOString(),
        ...(expiresAt !== null ? { expiresAt } : {}),
        scopes
      },
      secrets
    }
  }

  private contextOf(entry: LoadedPlugin): PluginContext {
    const logger = this.options.logger
    return {
      pluginId: entry.manifest.id,
      pluginVersion: entry.manifest.version,
      instanceKey: this.instanceKey,
      config: { ...entry.config },
      secrets: { ...entry.secrets },
      data: entry.data ?? {},
      logger: {
        info: (message) => logger?.info?.(`[plugin:${entry.manifest.id}] ${message}`),
        warn: (message) => logger?.warn?.(`[plugin:${entry.manifest.id}] ${message}`),
        error: (message) => logger?.error?.(`[plugin:${entry.manifest.id}] ${message}`)
      }
    }
  }

  private async loadDataFiles(entry: LoadedPlugin): Promise<Record<string, unknown[]>> {
    const declarations = entry.manifest.data
    if (declarations === undefined) return {}
    const root = resolve(entry.dir)
    const result: Record<string, unknown[]> = {}
    for (const [key, pattern] of Object.entries(declarations)) {
      if (typeof pattern !== 'string' || pattern.trim() === '') continue
      const documents: unknown[] = []
      const normalized = pattern.replace(/\\/g, '/')
      let files: string[] = []
      if (normalized.includes('*')) {
        const slash = normalized.lastIndexOf('/')
        const dirPart = slash === -1 ? '.' : normalized.slice(0, slash)
        const filePattern = slash === -1 ? normalized : normalized.slice(slash + 1)
        const dir = resolve(root, dirPart)
        if (dir !== root && !dir.startsWith(`${root}/`)) continue
        const escaped = filePattern
          .split('*')
          .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('.*')
        const matcher = new RegExp(`^${escaped}$`)
        const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
        files = entries
          .filter((item) => item.isFile() && matcher.test(item.name))
          .map((item) => join(dir, item.name))
          .sort()
      } else {
        const file = resolve(root, normalized)
        if (file !== root && !file.startsWith(`${root}/`)) continue
        files = [file]
      }
      for (const file of files) {
        try {
          const text = await readFile(file, 'utf8')
          const parsed = parseYaml(text) as unknown
          if (parsed !== undefined && parsed !== null) documents.push(parsed)
        } catch {
          // invalid data file is ignored; diagnostics show plugin status/templates
        }
      }
      result[key] = documents
    }
    return result
  }

  private validateManifest(manifest: PluginManifest): void {
    if (manifest === null || typeof manifest !== 'object') throw new Error('manifest must be an object')
    for (const field of ['id', 'name', 'version'] as const) {
      if (typeof manifest[field] !== 'string' || (manifest[field] as string).trim() === '') {
        throw new Error(`manifest.${field} is required`)
      }
    }
    if (manifest.configSchema !== undefined && typeof manifest.configSchema !== 'object') {
      throw new Error('manifest.configSchema must be an object')
    }
    if (manifest.setupSchema !== undefined && typeof manifest.setupSchema !== 'object') {
      throw new Error('manifest.setupSchema must be an object')
    }
    if (manifest.data !== undefined) {
      if (typeof manifest.data !== 'object' || manifest.data === null || Array.isArray(manifest.data)) {
        throw new Error('manifest.data must be an object of pattern strings')
      }
      for (const [key, pattern] of Object.entries(manifest.data)) {
        if (typeof pattern !== 'string') throw new Error(`manifest.data.${key} must be a string pattern`)
      }
    }
  }

  private requireEntry(pluginId: string): LoadedPlugin {
    const entry = this.entries.find((item) => item.manifest.id === pluginId)
    if (entry === undefined) throw new PluginHostError('PLUGIN_NOT_FOUND', `Plugin not found: ${pluginId}`)
    return entry
  }
}
