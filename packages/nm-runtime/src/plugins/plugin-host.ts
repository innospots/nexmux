import { createHash, randomBytes } from 'node:crypto'
import { access, readdir, readFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parse as parseYaml } from 'yaml'
import { assertSafeOutboundUrl, privateOutboundAllowed, type PluginInstanceService } from '@nexmux/nm-core'
import { computePluginDigest } from './digest.js'
import { applySchemaDefaults, extractSchemaSecrets, validateJsonSchema } from './schema.js'
import { isBuiltinUpstreamProtocol, normalizeUpstreamProtocol } from '../protocol/registry.js'
import type {
  JsonSchema,
  PluginAdapterUpstreamProtocol,
  PluginAuthManifest,
  PluginAuthorizeInput,
  PluginContext,
  PluginHookDefinition,
  PluginHookDescriptor,
  PluginHookKind,
  PluginHookResult,
  PluginHookStats,
  PluginManifest,
  PluginModule,
  PluginProviderAdapter,
  PluginProviderAdapterDescriptor,
  PluginProviderAdapterPatch,
  PluginProviderAdapterRequest,
  PluginPromptSkillDefinition,
  PluginPromptSkillDescriptor,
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
  /** Timeout for plugin provider adapter hooks (default 5000 ms). */
  adapterTimeoutMs?: number
  /** Timeout for plugin tool/prompt/monitor/middleware hooks (default 10000 ms). */
  hookTimeoutMs?: number
  /** Consecutive failures/timeouts before a plugin hook circuit opens (default 5). */
  hookFailureThreshold?: number
  /** Cooldown before a circuit-broken hook is probed again (default 30000 ms). */
  hookCooldownMs?: number
  /** Optional host allowlist for plugin outbound fetches (supports exact hosts and `.domain`/`*.domain`). */
  outboundAllowlist?: string[]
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
  promptSkills: number
  providerTemplates: number
  adapters: number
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
  promptSkills: PluginPromptSkillDefinition[]
  hooks: PluginHookDefinition[]
  templates: ProviderTemplateSeed[]
  adapters: PluginProviderAdapter[]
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

/** Discover plugin directories recursively (a directory with manifest.yaml is a plugin root; do not descend into it). */
async function discoverPluginDirectories(root: string, maxDepth = 3): Promise<string[]> {
  const result: string[] = []
  const walk = async (dir: string, depth: number): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    const directories = entries
      .filter((entry) => entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.'))
      .sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of directories) {
      const full = join(dir, entry.name)
      const hasManifest = await access(join(full, 'manifest.yaml')).then(
        () => true,
        () => false
      )
      if (hasManifest) {
        result.push(full)
        continue
      }
      if (depth < maxDepth) await walk(full, depth + 1)
    }
  }
  await walk(root, 0)
  return result
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string, code = 'PLUGIN_ADAPTER_TIMEOUT'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new PluginHostError(code, message)), timeoutMs)
    timer.unref?.()
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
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
  const adapters = pick('adapters')
  if (adapters !== undefined) module.adapters = adapters
  const tools = pick('tools')
  if (tools !== undefined) module.tools = tools
  const promptSkills = pick('promptSkills')
  if (promptSkills !== undefined) module.promptSkills = promptSkills
  const hooks = pick('hooks')
  if (hooks !== undefined) module.hooks = hooks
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
  private readonly hookTimeoutMs: number
  private readonly hookFailureThreshold: number
  private readonly hookCooldownMs: number
  private readonly outboundAllowlist: string[]
  private readonly allowPrivateOutbound: boolean
  private readonly hookStates = new Map<string, {
    pluginId: string
    hook: string
    invocations: number
    failures: number
    timeouts: number
    rejections: number
    consecutiveFailures: number
    circuitOpen: boolean
    circuitOpenUntil: number
    openedAt: string | null
    lastError: string | null
    lastDurationMs: number | null
  }>()

  constructor(private readonly options: PluginHostOptions = {}) {
    this.instanceKey = options.instanceKey ?? 'default'
    this.now = options.now ?? (() => new Date())
    this.hookTimeoutMs = Math.max(1, options.hookTimeoutMs ?? 10_000)
    this.hookFailureThreshold = Math.max(1, options.hookFailureThreshold ?? 5)
    this.hookCooldownMs = Math.max(0, options.hookCooldownMs ?? 30_000)
    const env = options.env ?? process.env
    this.allowPrivateOutbound = privateOutboundAllowed(env)
    const allowlist =
      options.outboundAllowlist ??
      (env.NEXMUX_PLUGIN_OUTBOUND_ALLOWLIST !== undefined
        ? env.NEXMUX_PLUGIN_OUTBOUND_ALLOWLIST.split(',').map((item) => item.trim())
        : [])
    this.outboundAllowlist = allowlist.filter((item) => item !== '')
  }

  private async safePluginFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const parsed = assertSafeOutboundUrl(url, { allowPrivate: this.allowPrivateOutbound, purpose: 'plugin' })
    if (this.outboundAllowlist.length > 0 && !this.outboundAllowlist.includes('*')) {
      const host = parsed.hostname.toLowerCase()
      const allowed = this.outboundAllowlist.some((entry) => {
        const pattern = entry.toLowerCase()
        if (pattern.startsWith('*.')) {
          const suffix = pattern.slice(2)
          return host === suffix || host.endsWith(`.${suffix}`)
        }
        if (pattern.startsWith('.')) {
          const suffix = pattern.slice(1)
          return host === suffix || host.endsWith(`.${suffix}`)
        }
        return host === pattern
      })
      if (!allowed) {
        throw new PluginHostError('PLUGIN_OUTBOUND_DENIED', `Outbound host ${host} is not in the plugin outbound allowlist`)
      }
    }
    return fetch(input, init)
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
    const pluginDirectories = await discoverPluginDirectories(root)
    if (pluginDirectories.length === 0) return
    await this.loadLock(root)
    for (const dir of pluginDirectories) {
      const manifestPath = join(dir, 'manifest.yaml')
      let manifest: PluginManifest
      try {
        const text = await readFile(manifestPath, 'utf8')
        manifest = parseYaml(text) as PluginManifest
        this.validateManifest(manifest)
      } catch (error) {
        this.entries.push({
          manifest: {
            id: relative(root, dir).split(/[\\/]/).join('-') || dir,
            name: relative(root, dir).split(/[\\/]/).join('-') || dir,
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
          promptSkills: [],
          hooks: [],
          templates: [],
          adapters: []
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
        promptSkills: [],
        hooks: [],
        templates: [],
        adapters: []
      }
      this.entries.push(entry)
      const lockProblem = this.verifyLockEntry(manifest.id, manifest.version, digest)
      if (lockProblem !== null) {
        entry.status = 'ERROR'
        entry.error = lockProblem
        continue
      }
      try {
        // Digest query busts Node's ESM module cache when an artifact is upgraded/reloaded in-process.
        const imported = (await import(`${pathToFileURL(entryPath).href}?v=${encodeURIComponent(digest)}`)) as Record<string, unknown>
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
        promptSkills: entry.promptSkills.length,
        providerTemplates: entry.templates.length,
        adapters: entry.adapters.length,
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
      if (!this.isEntryActive(entry)) continue
      for (const template of entry.templates) {
        result.push({ ...template, pluginId: entry.manifest.id })
      }
    }
    return result
  }

  tools(): PluginToolDescriptor[] {
    const descriptors: PluginToolDescriptor[] = []
    for (const entry of this.entries) {
      if (!this.isEntryActive(entry)) continue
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

  promptSkills(): PluginPromptSkillDescriptor[] {
    const descriptors: PluginPromptSkillDescriptor[] = []
    for (const entry of this.entries) {
      if (!this.isEntryActive(entry)) continue
      for (const skill of entry.promptSkills) {
        descriptors.push({
          name: skill.name,
          qualifiedName: `${entry.manifest.id}:${skill.name}`,
          title: skill.title ?? skill.name,
          description: skill.description ?? '',
          inputSchema: skill.inputSchema ?? skill.variablesSchema ?? { type: 'object' },
          models: skill.models ?? ['*'],
          tools: skill.tools ?? [],
          pluginId: entry.manifest.id,
          pluginName: entry.manifest.name,
          pluginVersion: entry.manifest.version,
          kind: 'promptSkill'
        })
      }
    }
    return descriptors
  }

  async renderPromptSkill(
    name: string,
    input: Record<string, unknown> = {}
  ): Promise<{ name: string; qualifiedName: string; pluginId: string; text: string; variables: Record<string, unknown> }> {
    let target: { entry: LoadedPlugin; skill: PluginPromptSkillDefinition; qualifiedName: string } | undefined
    for (const entry of this.entries) {
      if (!this.isEntryActive(entry)) continue
      for (const skill of entry.promptSkills) {
        const qualifiedName = `${entry.manifest.id}:${skill.name}`
        if (qualifiedName === name) {
          target = { entry, skill, qualifiedName }
          break
        }
        if (target === undefined && skill.name === name) target = { entry, skill, qualifiedName }
      }
      if (target !== undefined && target.qualifiedName === name) break
    }
    if (target === undefined) {
      throw new PluginHostError('PLUGIN_PROMPT_SKILL_NOT_FOUND', `Prompt skill not found: ${name}`)
    }
    const schema = target.skill.inputSchema ?? target.skill.variablesSchema
    const errors = validateJsonSchema(schema, input)
    if (errors.length > 0) {
      throw new PluginHostError(
        'PLUGIN_VALIDATION',
        `Invalid prompt skill variables for ${target.skill.name}`,
        errors.map((error) => ({ field: error.path, message: error.message }))
      )
    }
    let text: unknown
    if (target.skill.render !== undefined) {
      text = await this.runIsolatedHook(
        target.entry,
        `prompt:${target.skill.name}`,
        {
          timeoutMs: this.hookTimeoutMs,
          timeoutCode: 'PLUGIN_HOOK_TIMEOUT',
          timeoutMessage: `Prompt skill ${target.entry.manifest.id}:${target.skill.name} timed out`
        },
        () => Promise.resolve(target.skill.render!(input, this.contextOf(target.entry)))
      )
    } else {
      text = (target.skill.template ?? '').replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_match, key: string) => {
        const value = input[key]
        return value === undefined || value === null ? '' : String(value)
      })
    }
    if (typeof text !== 'string') {
      throw new PluginHostError('PLUGIN_OUTPUT_INVALID', `Prompt skill ${target.skill.name} returned a non-string result`)
    }
    return {
      name: target.skill.name,
      qualifiedName: target.qualifiedName,
      pluginId: target.entry.manifest.id,
      text,
      variables: input
    }
  }

  /** Compare discovered plugin artifacts against plugins.lock.yaml for multi-node drift detection. */
  lockDiagnostics(): {
    lockFile: string | null
    verifyLock: boolean
    lockError?: string
    verified: boolean
    entries: Array<{
      id: string
      lockedVersion: string | null
      lockedDigest: string | null
      actualVersion: string | null
      actualDigest: string | null
      status: 'MATCH' | 'MISMATCH' | 'UNLOCKED' | 'MISSING'
    }>
    drift: Array<{ id: string; status: string }>
  } {
    const actualById = new Map(this.entries.map((entry) => [entry.manifest.id, entry]))
    const lockPlugins = this.lockPlugins ?? new Map<string, PluginLockEntry>()
    const entries: Array<{
      id: string
      lockedVersion: string | null
      lockedDigest: string | null
      actualVersion: string | null
      actualDigest: string | null
      status: 'MATCH' | 'MISMATCH' | 'UNLOCKED' | 'MISSING'
    }> = []
    for (const [id, locked] of lockPlugins) {
      const actual = actualById.get(id)
      if (actual === undefined) {
        entries.push({
          id,
          lockedVersion: locked.version,
          lockedDigest: locked.digest,
          actualVersion: null,
          actualDigest: null,
          status: 'MISSING'
        })
      } else if (actual.digest !== locked.digest || actual.manifest.version !== locked.version) {
        entries.push({
          id,
          lockedVersion: locked.version,
          lockedDigest: locked.digest,
          actualVersion: actual.manifest.version,
          actualDigest: actual.digest,
          status: 'MISMATCH'
        })
      } else {
        entries.push({
          id,
          lockedVersion: locked.version,
          lockedDigest: locked.digest,
          actualVersion: actual.manifest.version,
          actualDigest: actual.digest,
          status: 'MATCH'
        })
      }
    }
    for (const entry of this.entries) {
      if (lockPlugins.has(entry.manifest.id)) continue
      entries.push({
        id: entry.manifest.id,
        lockedVersion: null,
        lockedDigest: null,
        actualVersion: entry.manifest.version,
        actualDigest: entry.digest,
        status: 'UNLOCKED'
      })
    }
    entries.sort((left, right) => left.id.localeCompare(right.id))
    const drift = entries.filter((entry) => entry.status !== 'MATCH').map((entry) => ({ id: entry.id, status: entry.status }))
    const verified = this.options.verifyLock !== false && this.lockError === undefined && drift.length === 0
    return {
      lockFile: this.options.lockFile ?? (this.options.pluginsDir ? join(resolve(this.options.pluginsDir), 'plugins.lock.yaml') : null),
      verifyLock: this.options.verifyLock !== false,
      ...(this.lockError !== undefined ? { lockError: this.lockError } : {}),
      verified,
      entries,
      drift
    }
  }

  /** List active plugin monitor/middleware hooks. */
  hooks(kind?: PluginHookKind, event?: string): PluginHookDescriptor[] {
    const descriptors: PluginHookDescriptor[] = []
    for (const entry of this.entries) {
      if (!this.isEntryActive(entry)) continue
      for (const hook of entry.hooks) {
        if (kind !== undefined && hook.kind !== kind) continue
        if (event !== undefined && hook.event !== event) continue
        descriptors.push({
          pluginId: entry.manifest.id,
          kind: hook.kind,
          event: hook.event,
          name: hook.name ?? `${hook.kind}:${hook.event}`,
          priority: typeof hook.priority === 'number' ? hook.priority : 0
        })
      }
    }
    return descriptors
  }

  /**
   * Run monitor/middleware hooks isolated from each other and from the core path:
   * timeout, exception, and circuit-breaker failures are captured per hook and never thrown.
   */
  async runHooks(kind: PluginHookKind, event: string, input: Record<string, unknown> = {}): Promise<PluginHookResult[]> {
    const targets: Array<{ entry: LoadedPlugin; hook: PluginHookDefinition; index: number }> = []
    for (const entry of this.entries) {
      if (!this.isEntryActive(entry)) continue
      entry.hooks.forEach((hook, index) => {
        if (hook.kind === kind && hook.event === event) targets.push({ entry, hook, index })
      })
    }
    targets.sort((left, right) => (right.hook.priority ?? 0) - (left.hook.priority ?? 0))
    const results: PluginHookResult[] = []
    for (const { entry, hook, index } of targets) {
      const name = hook.name ?? `${hook.kind}:${hook.event}:${index}`
      const started = performance.now()
      try {
        const result = await this.runIsolatedHook(
          entry,
          `hook:${hook.kind}:${hook.event}:${name}`,
          {
            timeoutMs: this.hookTimeoutMs,
            timeoutCode: 'PLUGIN_HOOK_TIMEOUT',
            timeoutMessage: `Plugin hook ${entry.manifest.id}:${name} timed out`
          },
          () => Promise.resolve(hook.handler(input, this.contextOf(entry)))
        )
        results.push({
          pluginId: entry.manifest.id,
          kind,
          event,
          name,
          ok: true,
          ...(result !== undefined ? { result } : {}),
          durationMs: Math.round(performance.now() - started)
        })
      } catch (error) {
        results.push({
          pluginId: entry.manifest.id,
          kind,
          event,
          name,
          ok: false,
          error: this.redactMessage(entry, error instanceof Error ? error.message : String(error)),
          durationMs: Math.round(performance.now() - started)
        })
      }
    }
    return results
  }

  /** Hook execution diagnostics (timeouts/failures/circuit state). */
  hookStats(pluginId?: string): PluginHookStats[] {
    return [...this.hookStates.values()]
      .filter((state) => pluginId === undefined || state.pluginId === pluginId)
      .map((state) => ({
        pluginId: state.pluginId,
        hook: state.hook,
        invocations: state.invocations,
        failures: state.failures,
        timeouts: state.timeouts,
        rejections: state.rejections,
        consecutiveFailures: state.consecutiveFailures,
        circuitOpen: state.circuitOpen,
        circuitOpenUntil: state.circuitOpenUntil > 0 ? new Date(state.circuitOpenUntil).toISOString() : null,
        openedAt: state.openedAt,
        lastError: state.lastError,
        lastDurationMs: state.lastDurationMs
      }))
  }

  /** Reset open hook circuit breakers (operator recovery / tests). */
  resetHookCircuit(pluginId?: string): number {
    let reset = 0
    for (const state of this.hookStates.values()) {
      if (pluginId !== undefined && state.pluginId !== pluginId) continue
      if (!state.circuitOpen) continue
      state.circuitOpen = false
      state.circuitOpenUntil = 0
      state.openedAt = null
      state.consecutiveFailures = 0
      reset += 1
    }
    return reset
  }

  private hookStateOf(pluginId: string, hook: string) {
    const key = `${pluginId}:${hook}`
    let state = this.hookStates.get(key)
    if (state === undefined) {
      state = {
        pluginId,
        hook,
        invocations: 0,
        failures: 0,
        timeouts: 0,
        rejections: 0,
        consecutiveFailures: 0,
        circuitOpen: false,
        circuitOpenUntil: 0,
        openedAt: null,
        lastError: null,
        lastDurationMs: null
      }
      this.hookStates.set(key, state)
    }
    return state
  }

  private async runIsolatedHook<T>(
    entry: LoadedPlugin,
    hookKey: string,
    options: { timeoutMs: number; timeoutCode: string; timeoutMessage: string },
    fn: () => Promise<T> | T
  ): Promise<T> {
    const state = this.hookStateOf(entry.manifest.id, hookKey)
    const now = this.now()
    if (state.circuitOpen) {
      if (state.circuitOpenUntil > now.getTime()) {
        state.rejections += 1
        throw new PluginHostError(
          'PLUGIN_HOOK_CIRCUIT_OPEN',
          `Plugin hook ${entry.manifest.id}:${hookKey} is disabled after repeated failures`
        )
      }
      state.circuitOpen = false
    }
    state.invocations += 1
    const started = performance.now()
    try {
      const result = await withTimeout(
        Promise.resolve().then(fn),
        options.timeoutMs,
        options.timeoutMessage,
        options.timeoutCode
      )
      state.consecutiveFailures = 0
      state.lastError = null
      state.lastDurationMs = Math.round(performance.now() - started)
      return result
    } catch (error) {
      state.failures += 1
      state.consecutiveFailures += 1
      if (error instanceof PluginHostError && error.code === options.timeoutCode) state.timeouts += 1
      state.lastError =
        error instanceof PluginHostError
          ? error.message
          : this.redactMessage(entry, error instanceof Error ? error.message : String(error))
      state.lastDurationMs = Math.round(performance.now() - started)
      if (state.consecutiveFailures >= this.hookFailureThreshold) {
        state.circuitOpen = true
        state.openedAt = now.toISOString()
        state.circuitOpenUntil = now.getTime() + this.hookCooldownMs
      }
      throw error
    }
  }

  /** All registered provider adapters (active and inactive) for diagnostics/listing. */
  providerAdapters(): PluginProviderAdapterDescriptor[] {
    const descriptors: PluginProviderAdapterDescriptor[] = []
    for (const entry of this.entries) {
      const active = this.isEntryActive(entry)
      for (const adapter of entry.adapters) {
        descriptors.push({
          pluginId: entry.manifest.id,
          id: adapter.id,
          qualifiedId: `${entry.manifest.id}:${adapter.id}`,
          protocols: [...adapter.protocols],
          upstreamProtocol: adapter.upstreamProtocol ?? 'openai-chat',
          active
        })
      }
    }
    return descriptors
  }

  /** Resolve an active provider adapter by adapter id or protocol (case-insensitive). */
  resolveProviderAdapter(key: string): { pluginId: string; adapterId: string; upstreamProtocol: PluginAdapterUpstreamProtocol } | undefined {
    const found = this.findAdapter(key)
    if (found === undefined) return undefined
    return {
      pluginId: found.entry.manifest.id,
      adapterId: found.adapter.id,
      upstreamProtocol: found.adapter.upstreamProtocol ?? 'openai-chat'
    }
  }

  /**
   * Run the active plugin adapter for `key`. Returns `null` when no active adapter matches,
   * `{}` when the adapter has no `prepareRequest` hook, or the validated request patch.
   */
  async prepareProviderRequest(key: string, input: PluginProviderAdapterRequest): Promise<PluginProviderAdapterPatch | null> {
    const found = this.findAdapter(key)
    if (found === undefined) return null
    const { entry, adapter } = found
    if (adapter.prepareRequest === undefined) return {}
    const timeoutMs = this.options.adapterTimeoutMs ?? 5_000
    let raw: unknown
    try {
      raw = await this.runIsolatedHook(
        entry,
        `adapter:${adapter.id}`,
        {
          timeoutMs,
          timeoutCode: 'PLUGIN_ADAPTER_TIMEOUT',
          timeoutMessage: `Plugin adapter ${entry.manifest.id}:${adapter.id} timed out`
        },
        () => Promise.resolve(adapter.prepareRequest!(input, this.contextOf(entry)))
      )
    } catch (error) {
      if (error instanceof PluginHostError) {
        if (error.code === 'PLUGIN_ADAPTER_TIMEOUT' || error.code === 'PLUGIN_ADAPTER_INVALID' || error.code === 'PLUGIN_HOOK_CIRCUIT_OPEN') {
          throw error
        }
      }
      const message = error instanceof Error ? error.message : String(error)
      throw new PluginHostError(
        'PLUGIN_ADAPTER_FAILED',
        `Plugin adapter ${entry.manifest.id}:${adapter.id} failed: ${this.redactMessage(entry, message, [input.credential.secret])}`
      )
    }
    return this.validateAdapterPatch(entry, adapter, raw)
  }

  /** Report whether configured providers can still resolve an active built-in or plugin adapter. */
  providerAdapterDiagnostics(
    providers: Array<{ code: string; name?: string | null; protocol: string; adapterId?: string | null; sourceTemplate?: string | null }>
  ): Record<string, unknown> {
    const items = providers.map((provider) => {
      const adapterId =
        typeof provider.adapterId === 'string' && provider.adapterId !== '' ? provider.adapterId : provider.protocol
      const resolution = this.resolveProviderAdapter(adapterId)
      const base = {
        code: provider.code,
        name: provider.name ?? null,
        protocol: provider.protocol,
        adapterId,
        sourceTemplate: provider.sourceTemplate ?? null
      }
      if (resolution !== undefined) {
        return {
          ...base,
          available: true,
          source: 'plugin' as const,
          pluginId: resolution.pluginId,
          adapter: resolution.adapterId,
          upstreamProtocol: resolution.upstreamProtocol
        }
      }
      if (isBuiltinUpstreamProtocol(adapterId) && isBuiltinUpstreamProtocol(provider.protocol)) {
        return { ...base, available: true, source: 'builtin' as const, upstreamProtocol: normalizeUpstreamProtocol(provider.protocol) }
      }
      return {
        ...base,
        available: false,
        source: 'missing' as const,
        reason: `Provider adapter ${adapterId} is unavailable (plugin disabled or uninstalled)`
      }
    })
    const missingProviders = items.filter((item) => !item.available).map((item) => item.code)
    const missingProtocols = [...new Set(items.filter((item) => !item.available).map((item) => item.protocol))]
    return {
      checked: items.length,
      unavailable: missingProviders.length,
      missingProviders,
      missingProtocols,
      items,
      adapters: this.providerAdapters()
    }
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
    const result = await this.runIsolatedHook(
      entry,
      `tool:${tool.name}`,
      {
        timeoutMs: this.hookTimeoutMs,
        timeoutCode: 'PLUGIN_HOOK_TIMEOUT',
        timeoutMessage: `Plugin tool ${entry.manifest.id}:${tool.name} timed out`
      },
      () => tool.handler(args, this.contextOf(entry))
    )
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
    if (entry.status !== 'ERROR' && entry.status !== 'DISABLED') entry.status = 'AUTHORIZED'
    await this.refreshCapabilityLists(entry)
    return this.describe(entry)
  }

  private instanceServiceOrThrow(): PluginInstanceService {
    if (this.options.instanceService === undefined) {
      throw new PluginHostError('PLUGIN_AUTH_STORAGE_UNAVAILABLE', 'Plugin OAuth requires an instance service')
    }
    return this.options.instanceService
  }

  private oauthFetcher(): typeof fetch {
    return this.options.oauthFetcher ?? fetch
  }

  private oauthClientId(entry: LoadedPlugin, input: Record<string, unknown> = {}): string {
    if (typeof input.clientId === 'string' && input.clientId !== '') return input.clientId
    if (typeof entry.config.clientId === 'string' && entry.config.clientId !== '') return entry.config.clientId
    if (typeof entry.manifest.auth?.oauth?.clientId === 'string' && entry.manifest.auth.oauth.clientId !== '') {
      return entry.manifest.auth.oauth.clientId!
    }
    return entry.manifest.id
  }

  private oauthClientSecret(entry: LoadedPlugin, input: Record<string, unknown> = {}): string {
    if (typeof input.clientSecret === 'string' && input.clientSecret !== '') return input.clientSecret
    if (typeof entry.secrets.clientSecret === 'string') return entry.secrets.clientSecret
    if (typeof entry.config.clientSecret === 'string') return entry.config.clientSecret
    return ''
  }

  private oauthAuthMetadata(
    entry: LoadedPlugin,
    method: string,
    json: Record<string, unknown>,
    extra: { scopes?: string[]; clientId?: string } = {}
  ): Record<string, unknown> {
    const now = this.now()
    const expiresIn = typeof json.expires_in === 'number' && Number.isFinite(json.expires_in) && json.expires_in > 0 ? json.expires_in : null
    return {
      method,
      tokenType: typeof json.token_type === 'string' && json.token_type !== '' ? json.token_type : 'Bearer',
      authorizedAt: now.toISOString(),
      ...(expiresIn !== null ? { expiresAt: new Date(now.getTime() + expiresIn * 1000).toISOString() } : {}),
      scopes: extra.scopes ?? entry.manifest.auth?.oauth?.scopes ?? [],
      ...(extra.clientId !== undefined && extra.clientId !== '' ? { clientId: extra.clientId } : {})
    }
  }

  private async oauthFetchToken(
    tokenUrl: string,
    params: Record<string, string>,
    clientId: string,
    clientSecret: string
  ): Promise<{ json: Record<string, unknown>; secrets: Record<string, string> }> {
    const body = new URLSearchParams(params)
    if (clientId !== '') body.set('client_id', clientId)
    if (clientSecret !== '') body.set('client_secret', clientSecret)
    const response = await this.oauthFetcher()(tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: body.toString()
    })
    const json = (await response.json().catch(() => ({}))) as Record<string, unknown>
    if (!response.ok || typeof json.access_token !== 'string') {
      throw new PluginHostError('PLUGIN_AUTH_FAILED', `OAuth token exchange failed with HTTP ${response.status}`)
    }
    const secrets: Record<string, string> = { accessToken: json.access_token }
    if (typeof json.refresh_token === 'string' && json.refresh_token !== '') secrets.refreshToken = json.refresh_token
    if (clientSecret !== '') secrets.clientSecret = clientSecret
    if (clientId !== '') secrets.clientId = clientId
    return { json, secrets }
  }

  private async finalizeAuthorized(
    entry: LoadedPlugin,
    method: string,
    auth: Record<string, unknown>,
    secrets: Record<string, string>,
    actorId: string | undefined,
    instanceKey: string
  ): Promise<PluginListDescriptor> {
    if (this.options.instanceService !== undefined) {
      await this.options.instanceService.authorize(entry.manifest.id, {
        auth,
        secrets,
        ...(actorId !== undefined ? { actorId } : {}),
        instanceKey
      })
    }
    entry.secrets = { ...entry.secrets, ...secrets }
    entry.authMethod = method
    if (entry.status !== 'ERROR' && entry.status !== 'DISABLED') entry.status = 'AUTHORIZED'
    await this.refreshCapabilityLists(entry)
    return this.describe(entry)
  }

  /** Start OAuth2 authorization-code+PKCE or device-code flow; pending state is encrypted in nm_plugin_instance. */
  async startOAuth(
    pluginId: string,
    input: { method?: string; redirectUri?: string; scopes?: string[]; actorId?: string; clientId?: string; clientSecret?: string; instanceKey?: string } = {}
  ): Promise<Record<string, unknown>> {
    const entry = this.requireEntry(pluginId)
    if (entry.module === null) throw new PluginHostError('PLUGIN_UNAVAILABLE', entry.error ?? 'plugin module unavailable')
    const methods = entry.manifest.auth?.methods ?? []
    const oauth = entry.manifest.auth?.oauth ?? {}
    const requested = typeof input.method === 'string' && input.method !== ''
      ? input.method
      : methods.includes('oauth2')
        ? 'oauth2'
        : methods.includes('device_code')
          ? 'device_code'
          : 'oauth2'
    if (requested !== 'oauth2' && requested !== 'device_code') {
      throw new PluginHostError('PLUGIN_AUTH_UNSUPPORTED', `Method ${requested} does not start an OAuth flow`)
    }
    if (!methods.includes(requested)) {
      throw new PluginHostError('PLUGIN_AUTH_UNSUPPORTED', `Method ${requested} is not supported by plugin ${pluginId}`)
    }
    const instanceService = this.instanceServiceOrThrow()
    const instanceKey = input.instanceKey ?? this.instanceKey
    const actorId = typeof input.actorId === 'string' ? input.actorId : undefined
    const clientId = this.oauthClientId(entry, input)
    const clientSecret = this.oauthClientSecret(entry, input)
    const scopes = Array.isArray(input.scopes) ? input.scopes.filter((item): item is string => typeof item === 'string' && item !== '') : oauth.scopes ?? []
    const now = this.now()

    if (requested === 'oauth2') {
      if (typeof oauth.authorizeUrl !== 'string' || oauth.authorizeUrl === '' || typeof oauth.tokenUrl !== 'string' || oauth.tokenUrl === '') {
        throw new PluginHostError('PLUGIN_AUTH_UNSUPPORTED', `plugin ${pluginId} does not configure an OAuth authorizeUrl/tokenUrl`)
      }
      const state = randomBytes(24).toString('base64url')
      const codeVerifier = randomBytes(48).toString('base64url')
      const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url')
      const nonce = randomBytes(16).toString('base64url')
      const redirectUri = typeof input.redirectUri === 'string' && input.redirectUri !== '' ? input.redirectUri : oauth.redirectUri ?? 'http://127.0.0.1/oauth/callback'
      const expiresAt = new Date(now.getTime() + 10 * 60_000).toISOString()
      await instanceService.setPendingAuth(
        pluginId,
        {
          method: 'oauth2',
          state,
          codeVerifier,
          nonce,
          redirectUri,
          scopes,
          clientId,
          tokenUrl: oauth.tokenUrl,
          createdAt: now.toISOString(),
          expiresAt
        },
        { instanceKey, ...(actorId !== undefined ? { actorId } : {}) }
      )
      const url = new URL(oauth.authorizeUrl)
      url.searchParams.set('response_type', 'code')
      url.searchParams.set('client_id', clientId)
      url.searchParams.set('redirect_uri', redirectUri)
      if (scopes.length > 0) url.searchParams.set('scope', scopes.join(' '))
      url.searchParams.set('state', state)
      url.searchParams.set('nonce', nonce)
      url.searchParams.set('code_challenge', codeChallenge)
      url.searchParams.set('code_challenge_method', 'S256')
      return { kind: 'redirect', method: 'oauth2', url: url.toString(), state, redirectUri, expiresAt }
    }

    const deviceAuthorizeUrl = oauth.deviceAuthorizeUrl ?? ''
    const deviceTokenUrl = oauth.deviceTokenUrl ?? oauth.tokenUrl ?? ''
    if (deviceAuthorizeUrl === '' || deviceTokenUrl === '') {
      throw new PluginHostError('PLUGIN_AUTH_UNSUPPORTED', `plugin ${pluginId} does not configure a device authorization endpoint`)
    }
    const params = new URLSearchParams({ client_id: clientId })
    if (scopes.length > 0) params.set('scope', scopes.join(' '))
    const response = await this.oauthFetcher()(deviceAuthorizeUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: params.toString()
    })
    const json = (await response.json().catch(() => ({}))) as Record<string, unknown>
    if (!response.ok || typeof json.device_code !== 'string' || json.device_code === '') {
      throw new PluginHostError('PLUGIN_AUTH_FAILED', `OAuth device authorization failed with HTTP ${response.status}`)
    }
    const expiresIn = typeof json.expires_in === 'number' && Number.isFinite(json.expires_in) && json.expires_in > 0 ? Math.min(json.expires_in, 600) : 600
    const expiresAt = new Date(now.getTime() + expiresIn * 1000).toISOString()
    const interval = typeof json.interval === 'number' && json.interval > 0 ? json.interval : 5
    const userCode = typeof json.user_code === 'string' ? json.user_code : ''
    const verificationUri =
      typeof json.verification_uri === 'string'
        ? json.verification_uri
        : typeof json.verification_url === 'string'
          ? json.verification_url
          : ''
    await instanceService.setPendingAuth(
      pluginId,
      {
        method: 'device_code',
        state: randomBytes(16).toString('base64url'),
        deviceCode: json.device_code,
        userCode,
        verificationUri,
        interval,
        scopes,
        clientId,
        tokenUrl: deviceTokenUrl,
        createdAt: now.toISOString(),
        expiresAt
      },
      { instanceKey, ...(actorId !== undefined ? { actorId } : {}) }
    )
    return { kind: 'device_code', method: 'device_code', userCode, verificationUri, interval, expiresAt }
  }

  /** Complete OAuth2 authorization-code callback: validates state once, exchanges code with PKCE verifier and stores tokens encrypted. */
  async completeOAuth(
    pluginId: string,
    input: { code?: string; state?: string; actorId?: string; instanceKey?: string; clientSecret?: string } = {}
  ): Promise<PluginListDescriptor> {
    const entry = this.requireEntry(pluginId)
    if (entry.module === null) throw new PluginHostError('PLUGIN_UNAVAILABLE', entry.error ?? 'plugin module unavailable')
    if (typeof input.code !== 'string' || input.code.trim() === '' || typeof input.state !== 'string' || input.state === '') {
      throw new PluginHostError('PLUGIN_AUTH_INVALID', 'code and state are required')
    }
    const instanceService = this.instanceServiceOrThrow()
    const instanceKey = input.instanceKey ?? this.instanceKey
    const actorId = typeof input.actorId === 'string' ? input.actorId : undefined
    const consumed = await instanceService.consumePendingAuth(pluginId, {
      instanceKey,
      state: input.state,
      method: 'oauth2',
      now: this.now(),
      ...(actorId !== undefined ? { actorId } : {})
    })
    if (consumed.status === 'expired') {
      throw new PluginHostError('PLUGIN_AUTH_EXPIRED', 'OAuth authorization state has expired')
    }
    if (consumed.status !== 'ok' || consumed.pending === undefined) {
      throw new PluginHostError('PLUGIN_AUTH_STATE_INVALID', 'OAuth authorization state is invalid or already used')
    }
    const pending = consumed.pending
    const tokenUrl = typeof pending.tokenUrl === 'string' ? pending.tokenUrl : entry.manifest.auth?.oauth?.tokenUrl ?? ''
    if (tokenUrl === '') throw new PluginHostError('PLUGIN_AUTH_UNSUPPORTED', `plugin ${pluginId} does not configure an OAuth tokenUrl`)
    const clientId = typeof pending.clientId === 'string' ? pending.clientId : this.oauthClientId(entry)
    const clientSecret = this.oauthClientSecret(entry, input)
    const scopes = Array.isArray(pending.scopes) ? pending.scopes.filter((item): item is string => typeof item === 'string') : []
    const params: Record<string, string> = { grant_type: 'authorization_code', code: input.code.trim() }
    if (typeof pending.redirectUri === 'string' && pending.redirectUri !== '') params.redirect_uri = pending.redirectUri
    if (typeof pending.codeVerifier === 'string' && pending.codeVerifier !== '') params.code_verifier = pending.codeVerifier
    const { json, secrets } = await this.oauthFetchToken(tokenUrl, params, clientId, clientSecret)
    const auth = this.oauthAuthMetadata(entry, 'oauth2', json, { scopes, clientId })
    return this.finalizeAuthorized(entry, 'oauth2', auth, secrets, actorId, instanceKey)
  }

  /** Poll the device authorization token endpoint; persists tokens on success and clears pending state. */
  async pollDeviceCode(
    pluginId: string,
    input: { actorId?: string; instanceKey?: string; clientSecret?: string } = {}
  ): Promise<Record<string, unknown>> {
    const entry = this.requireEntry(pluginId)
    if (entry.module === null) throw new PluginHostError('PLUGIN_UNAVAILABLE', entry.error ?? 'plugin module unavailable')
    const instanceService = this.instanceServiceOrThrow()
    const instanceKey = input.instanceKey ?? this.instanceKey
    const actorId = typeof input.actorId === 'string' ? input.actorId : undefined
    const peeked = await instanceService.peekPendingAuth(pluginId, { instanceKey, now: this.now(), ...(actorId !== undefined ? { actorId } : {}) })
    if (peeked.status === 'expired') return { status: 'expired', expiresAt: peeked.expiresAt ?? null }
    if (peeked.status !== 'ok' || peeked.pending === undefined || peeked.pending.method !== 'device_code') {
      return { status: 'invalid' }
    }
    const pending = peeked.pending
    const tokenUrl =
      typeof pending.tokenUrl === 'string'
        ? pending.tokenUrl
        : entry.manifest.auth?.oauth?.deviceTokenUrl ?? entry.manifest.auth?.oauth?.tokenUrl ?? ''
    if (tokenUrl === '') throw new PluginHostError('PLUGIN_AUTH_UNSUPPORTED', `plugin ${pluginId} does not configure a device token endpoint`)
    const clientId = typeof pending.clientId === 'string' ? pending.clientId : this.oauthClientId(entry)
    const clientSecret = this.oauthClientSecret(entry, input)
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: typeof pending.deviceCode === 'string' ? pending.deviceCode : '',
      client_id: clientId
    })
    if (clientSecret !== '') body.set('client_secret', clientSecret)
    const response = await this.oauthFetcher()(tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: body.toString()
    })
    const json = (await response.json().catch(() => ({}))) as Record<string, unknown>
    if (response.ok && typeof json.access_token === 'string') {
      await instanceService.clearPendingAuth(pluginId, { instanceKey, ...(actorId !== undefined ? { actorId } : {}) })
      const scopes = Array.isArray(pending.scopes) ? pending.scopes.filter((item): item is string => typeof item === 'string') : []
      const auth = this.oauthAuthMetadata(entry, 'device_code', json, { scopes, clientId })
      const secrets: Record<string, string> = { accessToken: json.access_token }
      if (typeof json.refresh_token === 'string' && json.refresh_token !== '') secrets.refreshToken = json.refresh_token
      if (clientSecret !== '') secrets.clientSecret = clientSecret
      if (clientId !== '') secrets.clientId = clientId
      const plugin = await this.finalizeAuthorized(entry, 'device_code', auth, secrets, actorId, instanceKey)
      return { status: 'authorized', expiresAt: pending.expiresAt, plugin }
    }
    const error = typeof json.error === 'string' ? json.error : ''
    if (error === 'authorization_pending') {
      return { status: 'pending', interval: typeof pending.interval === 'number' ? pending.interval : 5, expiresAt: pending.expiresAt }
    }
    if (error === 'slow_down') {
      const interval = typeof json.interval === 'number' && json.interval > 0 ? json.interval : (typeof pending.interval === 'number' ? pending.interval : 5) + 5
      return { status: 'pending', interval, expiresAt: pending.expiresAt }
    }
    if (error === 'access_denied' || error === 'expired_token') {
      await instanceService.clearPendingAuth(pluginId, { instanceKey, ...(actorId !== undefined ? { actorId } : {}) })
      return { status: error === 'access_denied' ? 'denied' : 'expired', expiresAt: pending.expiresAt }
    }
    throw new PluginHostError('PLUGIN_AUTH_FAILED', `OAuth device token request failed with HTTP ${response.status}`)
  }

  /** Refresh OAuth tokens using the stored refresh token. */
  async refreshAuth(pluginId: string, input: { actorId?: string; instanceKey?: string; clientSecret?: string } = {}): Promise<PluginListDescriptor> {
    const entry = this.requireEntry(pluginId)
    if (entry.module === null) throw new PluginHostError('PLUGIN_UNAVAILABLE', entry.error ?? 'plugin module unavailable')
    const instanceService = this.instanceServiceOrThrow()
    const instanceKey = input.instanceKey ?? this.instanceKey
    const actorId = typeof input.actorId === 'string' ? input.actorId : undefined
    const instance = await instanceService.get(pluginId, instanceKey)
    if (instance === null) throw new PluginHostError('PLUGIN_AUTH_INVALID', `plugin ${pluginId} is not configured`)
    const secrets = await instanceService.resolveSecrets(pluginId, instanceKey)
    if (typeof secrets.refreshToken !== 'string' || secrets.refreshToken === '') {
      throw new PluginHostError('PLUGIN_AUTH_INVALID', `plugin ${pluginId} has no refresh token`)
    }
    const oauth = entry.manifest.auth?.oauth ?? {}
    const tokenUrl = oauth.refreshUrl ?? oauth.tokenUrl ?? ''
    if (tokenUrl === '') throw new PluginHostError('PLUGIN_AUTH_UNSUPPORTED', `plugin ${pluginId} does not configure an OAuth refreshUrl/tokenUrl`)
    const clientId = this.oauthClientId(entry)
    const clientSecret = this.oauthClientSecret(entry, input)
    try {
      const { json, secrets: nextSecrets } = await this.oauthFetchToken(
        tokenUrl,
        { grant_type: 'refresh_token', refresh_token: secrets.refreshToken },
        clientId,
        clientSecret
      )
      const previousAuth = (instance.auth ?? {}) as Record<string, unknown>
      const method = typeof previousAuth.method === 'string' ? previousAuth.method : 'oauth2'
      const scopes = Array.isArray(previousAuth.scopes)
        ? previousAuth.scopes.filter((item): item is string => typeof item === 'string')
        : oauth.scopes ?? []
      const auth = {
        ...previousAuth,
        ...this.oauthAuthMetadata(entry, method, json, { scopes, clientId }),
        refreshedAt: this.now().toISOString()
      }
      return await this.finalizeAuthorized(entry, method, auth, nextSecrets, actorId, instanceKey)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await instanceService.setStatus(pluginId, 'ERROR', {
        error: message,
        ...(actorId !== undefined ? { actorId } : {}),
        instanceKey
      })
      entry.status = 'ERROR'
      throw error
    }
  }

  /** Best-effort OAuth token revocation and local credential invalidation (NEEDS_AUTH). */
  async revokeAuth(pluginId: string, input: { actorId?: string; instanceKey?: string } = {}): Promise<PluginListDescriptor> {
    const entry = this.requireEntry(pluginId)
    const instanceService = this.instanceServiceOrThrow()
    const instanceKey = input.instanceKey ?? this.instanceKey
    const actorId = typeof input.actorId === 'string' ? input.actorId : undefined
    const secrets = await instanceService.resolveSecrets(pluginId, instanceKey).catch(() => ({} as Record<string, string>))
    const revokeUrl = entry.manifest.auth?.oauth?.revokeUrl
    const token = secrets.refreshToken ?? secrets.accessToken
    if (typeof revokeUrl === 'string' && revokeUrl !== '' && typeof token === 'string' && token !== '') {
      try {
        const body = new URLSearchParams({
          token,
          token_type_hint: typeof secrets.refreshToken === 'string' ? 'refresh_token' : 'access_token'
        })
        const clientId = this.oauthClientId(entry)
        const clientSecret = this.oauthClientSecret(entry)
        if (clientId !== '') body.set('client_id', clientId)
        if (clientSecret !== '') body.set('client_secret', clientSecret)
        await this.oauthFetcher()(revokeUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
          body: body.toString()
        })
      } catch {
        // best-effort revocation; local credentials are still removed
      }
    }
    await instanceService.revoke(pluginId, { instanceKey, ...(actorId !== undefined ? { actorId } : {}) })
    delete entry.secrets.accessToken
    delete entry.secrets.refreshToken
    delete entry.secrets.idToken
    entry.authMethod = undefined
    if (entry.status !== 'DISABLED') entry.status = 'NEEDS_AUTH'
    await this.refreshCapabilityLists(entry)
    return this.describe(entry)
  }

  /** Rotate an API key for a plugin authorized via apiKey. */
  async rotateApiKey(
    pluginId: string,
    input: { apiKey?: string; actorId?: string; instanceKey?: string } = {}
  ): Promise<PluginListDescriptor> {
    const entry = this.requireEntry(pluginId)
    if (entry.module === null) throw new PluginHostError('PLUGIN_UNAVAILABLE', entry.error ?? 'plugin module unavailable')
    const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
    if (apiKey === '') throw new PluginHostError('PLUGIN_AUTH_INVALID', 'apiKey is required')
    const instanceService = this.instanceServiceOrThrow()
    const instanceKey = input.instanceKey ?? this.instanceKey
    const actorId = typeof input.actorId === 'string' ? input.actorId : undefined
    const auth = {
      method: 'apiKey',
      authorizedAt: this.now().toISOString(),
      hint: apiKey.length > 4 ? `****${apiKey.slice(-4)}` : '****',
      headerName: entry.manifest.auth?.apiKey?.headerName ?? 'Authorization'
    }
    return this.finalizeAuthorized(entry, 'apiKey', auth, { apiKey }, actorId, instanceKey)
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
    this.rebuildToolMap()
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
        promptSkills: entry.promptSkills.map((skill) => skill.name),
        providerTemplates: entry.templates.map((template) => template.code),
        adapters: entry.adapters.map((adapter) => ({
          id: adapter.id,
          protocols: adapter.protocols,
          upstreamProtocol: adapter.upstreamProtocol ?? 'openai-chat',
          active: this.isEntryActive(entry)
        })),
        hooks: entry.hooks.map((hook, index) => ({
          kind: hook.kind,
          event: hook.event,
          name: hook.name ?? `${hook.kind}:${hook.event}:${index}`,
          priority: hook.priority ?? 0,
          active: this.isEntryActive(entry)
        })),
        hookStats: this.hookStats(entry.manifest.id),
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

  private isEntryActive(entry: LoadedPlugin): boolean {
    return (
      entry.module !== null &&
      entry.status !== 'DISABLED' &&
      entry.status !== 'ERROR' &&
      entry.status !== 'NEEDS_AUTH'
    )
  }

  private findAdapter(key: string): { entry: LoadedPlugin; adapter: PluginProviderAdapter } | undefined {
    const normalized = key.trim().toLowerCase()
    if (normalized === '') return undefined
    for (const entry of this.entries) {
      if (!this.isEntryActive(entry)) continue
      const byId = entry.adapters.find((adapter) => adapter.id.toLowerCase() === normalized)
      if (byId !== undefined) return { entry, adapter: byId }
    }
    for (const entry of this.entries) {
      if (!this.isEntryActive(entry)) continue
      const byProtocol = entry.adapters.find((adapter) => adapter.protocols.some((protocol) => protocol.toLowerCase() === normalized))
      if (byProtocol !== undefined) return { entry, adapter: byProtocol }
    }
    return undefined
  }

  private normalizeAdapters(entry: LoadedPlugin, raw: unknown): PluginProviderAdapter[] {
    if (!Array.isArray(raw)) return []
    const adapters: PluginProviderAdapter[] = []
    for (const item of raw) {
      if (item === null || typeof item !== 'object') continue
      const candidate = item as Record<string, unknown>
      const id = typeof candidate.id === 'string' ? candidate.id.trim() : ''
      const protocols = Array.isArray(candidate.protocols)
        ? candidate.protocols
            .filter((protocol): protocol is string => typeof protocol === 'string' && protocol.trim() !== '')
            .map((protocol) => protocol.trim())
        : []
      if (id === '' || protocols.length === 0) continue
      const declared = typeof candidate.upstreamProtocol === 'string' ? candidate.upstreamProtocol : 'openai-chat'
      if (!isBuiltinUpstreamProtocol(declared)) {
        throw new PluginHostError('PLUGIN_ADAPTER_INVALID', `Adapter ${id} declares unsupported upstreamProtocol ${declared}`)
      }
      if (candidate.prepareRequest !== undefined && typeof candidate.prepareRequest !== 'function') {
        throw new PluginHostError('PLUGIN_ADAPTER_INVALID', `Adapter ${id} prepareRequest must be a function`)
      }
      adapters.push({
        id,
        protocols,
        upstreamProtocol: normalizeUpstreamProtocol(declared),
        ...(typeof candidate.prepareRequest === 'function'
          ? { prepareRequest: candidate.prepareRequest as PluginProviderAdapter['prepareRequest'] }
          : {})
      })
    }
    return adapters
  }

  private validateAdapterPatch(
    entry: LoadedPlugin,
    adapter: PluginProviderAdapter,
    raw: unknown
  ): PluginProviderAdapterPatch {
    if (raw === undefined || raw === null) return {}
    if (typeof raw !== 'object' || Array.isArray(raw)) {
      throw new PluginHostError('PLUGIN_ADAPTER_INVALID', `Plugin adapter ${entry.manifest.id}:${adapter.id} returned an invalid patch`)
    }
    const candidate = raw as Record<string, unknown>
    const patch: PluginProviderAdapterPatch = {}
    if (candidate.url !== undefined) {
      if (typeof candidate.url !== 'string' || !/^https?:\/\//i.test(candidate.url)) {
        throw new PluginHostError('PLUGIN_ADAPTER_INVALID', `Plugin adapter ${entry.manifest.id}:${adapter.id} returned an invalid url`)
      }
      patch.url = candidate.url
    }
    for (const field of ['headers', 'query'] as const) {
      const value = candidate[field]
      if (value === undefined) continue
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new PluginHostError('PLUGIN_ADAPTER_INVALID', `Plugin adapter ${entry.manifest.id}:${adapter.id} returned invalid ${field}`)
      }
      const record: Record<string, string> = {}
      for (const [name, item] of Object.entries(value as Record<string, unknown>)) {
        if (typeof item !== 'string') {
          throw new PluginHostError('PLUGIN_ADAPTER_INVALID', `Plugin adapter ${entry.manifest.id}:${adapter.id} returned non-string ${field}.${name}`)
        }
        record[name] = item
      }
      patch[field] = record
    }
    if (candidate.removeHeaders !== undefined) {
      if (!Array.isArray(candidate.removeHeaders) || candidate.removeHeaders.some((item) => typeof item !== 'string')) {
        throw new PluginHostError('PLUGIN_ADAPTER_INVALID', `Plugin adapter ${entry.manifest.id}:${adapter.id} returned invalid removeHeaders`)
      }
      patch.removeHeaders = (candidate.removeHeaders as string[]).map((item) => item.trim()).filter((item) => item !== '')
    }
    if (candidate.body !== undefined) {
      if (candidate.body === null || typeof candidate.body !== 'object' || Array.isArray(candidate.body)) {
        throw new PluginHostError('PLUGIN_ADAPTER_INVALID', `Plugin adapter ${entry.manifest.id}:${adapter.id} returned invalid body`)
      }
      patch.body = candidate.body as Record<string, unknown>
    }
    return patch
  }

  private redactMessage(entry: LoadedPlugin, message: string, extraSecrets: string[] = []): string {
    let output = message.length > 300 ? `${message.slice(0, 300)}…` : message
    for (const secret of [...Object.values(entry.secrets), ...extraSecrets]) {
      if (typeof secret === 'string' && secret.length >= 4) {
        output = output.split(secret).join('[REDACTED]')
      }
    }
    return output
  }

  private async loadLock(root: string): Promise<void> {
    this.lockPlugins = undefined
    this.lockError = undefined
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
    entry.promptSkills = []
    entry.hooks = []
    entry.templates = []
    entry.adapters = []
    if (entry.module === null) return
    const context = this.contextOf(entry)
    if (entry.module.providerTemplates !== undefined) {
      const templates = await entry.module.providerTemplates(context)
      entry.templates = (templates ?? []).filter((template) => template && typeof template.code === 'string' && typeof template.baseUrl === 'string' && typeof template.protocol === 'string')
    }
    if (entry.module.adapters !== undefined) {
      entry.adapters = this.normalizeAdapters(entry, await entry.module.adapters(context))
    }
    if (entry.module.tools !== undefined) {
      const tools = await entry.module.tools(context)
      entry.tools = (tools ?? []).filter((tool) => tool && typeof tool.name === 'string' && typeof tool.handler === 'function')
    }
    if (entry.module.promptSkills !== undefined) {
      const skills = await entry.module.promptSkills(context)
      entry.promptSkills = (skills ?? []).filter(
        (skill) =>
          skill &&
          typeof skill.name === 'string' &&
          (typeof skill.template === 'string' || typeof skill.render === 'function')
      )
    }
    if (entry.module.hooks !== undefined) {
      const hooks = await entry.module.hooks(context)
      entry.hooks = (hooks ?? []).filter(
        (hook) =>
          hook &&
          (hook.kind === 'monitor' || hook.kind === 'middleware') &&
          typeof hook.event === 'string' &&
          hook.event !== '' &&
          typeof hook.handler === 'function'
      )
    }
    this.rebuildToolMap()
  }

  private rebuildToolMap(): void {
    this.toolMap.clear()
    for (const entry of this.entries) {
      if (!this.isEntryActive(entry)) continue
      for (const tool of entry.tools) {
        const qualified = `${entry.manifest.id}:${tool.name}`
        this.toolMap.set(qualified, { entry, tool })
        if (!this.toolMap.has(tool.name)) this.toolMap.set(tool.name, { entry, tool })
      }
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
      promptSkills: entry.promptSkills.length,
      providerTemplates: entry.templates.length,
      adapters: entry.adapters.length,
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
      fetch: (input: RequestInfo | URL, init?: RequestInit) => this.safePluginFetch(input, init),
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
