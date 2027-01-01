import { resolve } from 'node:path'
import type { Context } from 'cordis'
import type { ComlinoComponentDefinition } from '@comlino/core/runtime'
import type { DatabaseService } from '@comlino/core/database'
import type { ApiRegistry } from '@comlino/service'
import {
  ConfigSnapshotBuilder,
  DetailLogStore,
  LimitCounterService,
  PluginInstanceService,
  RequestLogService,
  credentialCipherFromEnv,
  type AppKeySecretHasher,
  type ConfigSnapshot,
  type CredentialCipher
} from '@nexmux/nm-core'
import { DistributedRateLimiter } from '../policy/distributed-rate-limit.js'
import { DistributedQuotaService } from '../policy/distributed-quota.js'
import { PluginHost } from '../plugins/plugin-host.js'
import { PluginInstaller, normalizePluginInstallSource } from '../plugins/plugin-installer.js'
import { RuntimeDebugChannel } from '../debug/runtime-debug-channel.js'
import { GatewayService, type GatewayServiceOptions } from '../gateway/gateway-service.js'
import type { GatewayPolicyOptions } from '../gateway/policy-engine.js'
import type { GatewayNativeResponse } from '../gateway/types.js'
import { HttpSnapshotSource } from '../snapshot/http-snapshot-source.js'
import { SnapshotManager, type SnapshotSource } from '../snapshot/snapshot-manager.js'
import { RuntimeTelemetry } from '../telemetry/runtime-telemetry.js'
import { ObserverDispatcher } from '../telemetry/observer.js'
import { UndiciTransport, type UpstreamTransport, type UpstreamTransportOptions } from '../upstream/transport.js'

export interface NexmuxRuntimeComponentOptions {
  snapshotSource?: SnapshotSource
  snapshotManager?: SnapshotManager
  snapshotUrl?: string
  snapshotToken?: string | (() => Promise<string> | string)
  useLocalDatabaseSnapshot?: boolean
  snapshotRefreshMs?: number
  transport?: UpstreamTransport
  upstream?: UpstreamTransportOptions
  telemetry?: RuntimeTelemetry
  policyOptions?: GatewayPolicyOptions
  cipher?: CredentialCipher
  appKeyHasher?: AppKeySecretHasher
  defaultTimeoutMs?: number
  disableRequestLog?: boolean
  registerRoutes?: boolean
  env?: NodeJS.ProcessEnv
  pluginsDir?: string
  pluginsLockFile?: string
  verifyPluginLock?: boolean
  pluginInstallRoots?: string[]
  detailLogDir?: string
  useDatabaseRateLimit?: boolean
  metricsPath?: string | false
  oauthFetcher?: typeof fetch
  observerQueueCapacity?: number
  observerTimeoutMs?: number
  gracefulShutdownMs?: number
}

export const NEXMUX_RUNTIME_LIVE_SERVICE = 'nexmux.runtime.live'
export const NEXMUX_RUNTIME_DEBUG_SERVICE = 'nexmux.runtime.debug'
export const NEXMUX_RUNTIME_GATEWAY_SERVICE = 'nexmux.runtime.gateway'
export const NEXMUX_RUNTIME_PLUGINS_SERVICE = 'nexmux.runtime.plugins'

function settingsMapOf(
  settings: { list(): Promise<Array<{ key: string; value: unknown }>> } | undefined
): () => Promise<Record<string, unknown>> {
  return async () => {
    if (settings === undefined) return {}
    const entries = await settings.list()
    const result: Record<string, unknown> = {}
    for (const entry of entries) {
      if (entry.key.startsWith('nexmux.service.')) {
        result[entry.key.slice('nexmux.service.'.length)] = entry.value
      }
    }
    return result
  }
}

/** Build the runtime Cordis component (gateway routes, snapshot manager, live telemetry, debug channel). */
export function createNexmuxRuntimeComponent(
  options: NexmuxRuntimeComponentOptions = {}
): ComlinoComponentDefinition {
  const inject =
    options.useLocalDatabaseSnapshot === true &&
    options.snapshotSource === undefined &&
    options.snapshotManager === undefined
      ? ['api', 'database', 'settings']
      : ['api']
  return {
    id: 'nexmux.runtime',
    provides: [
      NEXMUX_RUNTIME_LIVE_SERVICE,
      NEXMUX_RUNTIME_DEBUG_SERVICE,
      NEXMUX_RUNTIME_GATEWAY_SERVICE
    ],
    inject,
    async apply(ctx: Context) {
      let manager = options.snapshotManager
      if (manager === undefined) {
        let source = options.snapshotSource
        if (source === undefined && options.snapshotUrl !== undefined) {
          source = new HttpSnapshotSource({
            baseUrl: options.snapshotUrl,
            ...(options.snapshotToken !== undefined ? { token: options.snapshotToken } : {})
          })
        }
        if (source === undefined && options.useLocalDatabaseSnapshot === true) {
          const db = ctx.get('database') as DatabaseService
          const settings = ctx.get('settings') as
            | { list(): Promise<Array<{ key: string; value: unknown }>> }
            | undefined
          const builder = new ConfigSnapshotBuilder(db, { serviceSettings: settingsMapOf(settings) })
          source = { get: (): Promise<ConfigSnapshot> => builder.build() }
        }
        if (source === undefined) {
          throw new Error('Nexmux runtime requires snapshotSource, snapshotUrl or useLocalDatabaseSnapshot')
        }
        manager = new SnapshotManager({ source })
      }
      const snapshotManager = manager
      await snapshotManager.refresh().catch(() => undefined)
      const refreshMs = options.snapshotRefreshMs ?? 15_000
      let timer: ReturnType<typeof setInterval> | undefined
      if (refreshMs > 0) {
        timer = setInterval(() => {
          void snapshotManager.refresh().catch(() => undefined)
        }, refreshMs)
        timer.unref?.()
      }

      const telemetry = options.telemetry ?? new RuntimeTelemetry()
      const dispatcher = new ObserverDispatcher({
        capacity:
          options.observerQueueCapacity ??
          (Number(process.env.NEXMUX_OBSERVER_QUEUE_CAPACITY) > 0 ? Number(process.env.NEXMUX_OBSERVER_QUEUE_CAPACITY) : 1_000),
        timeoutMs:
          options.observerTimeoutMs ??
          (Number(process.env.NEXMUX_OBSERVER_TIMEOUT_MS) > 0 ? Number(process.env.NEXMUX_OBSERVER_TIMEOUT_MS) : 5_000),
        metrics: {
          recordObserverDrop: (observer, reason) => telemetry.recordObserverDrop(observer, reason),
          recordObserverProcessed: (observer, outcome) => telemetry.recordObserverProcessed(observer, outcome)
        }
      })
      telemetry.setObserverSink((event) => dispatcher.publish(event))
      const db = (() => {
        try {
          return ctx.get('database') as DatabaseService | undefined
        } catch {
          return undefined
        }
      })()
      const requestLog =
        db !== undefined && options.disableRequestLog !== true ? new RequestLogService(db) : undefined
      const cipher =
        options.cipher ??
        (() => {
          try {
            return credentialCipherFromEnv(options.env)
          } catch {
            return undefined
          }
        })()
      const detailLogDir =
        options.detailLogDir ?? process.env.NEXMUX_DETAIL_LOG_DIR ?? resolve(process.cwd(), 'data', 'detail-logs')
      const detailStore = new DetailLogStore(detailLogDir)
      const pluginInstances = db !== undefined ? new PluginInstanceService(db, cipher) : undefined
      const resolvedPluginsDir =
        options.pluginsDir !== undefined
          ? options.pluginsDir
          : process.env.NEXMUX_PLUGINS_DIR !== undefined && process.env.NEXMUX_PLUGINS_DIR.trim() !== ''
            ? process.env.NEXMUX_PLUGINS_DIR
            : undefined
      const pluginHost = new PluginHost({
        ...(resolvedPluginsDir !== undefined ? { pluginsDir: resolvedPluginsDir } : {}),
        ...(options.pluginsLockFile !== undefined ? { lockFile: options.pluginsLockFile } : {}),
        verifyLock: options.verifyPluginLock ?? true,
        ...(pluginInstances !== undefined ? { instanceService: pluginInstances } : {}),
        ...(options.oauthFetcher !== undefined ? { oauthFetcher: options.oauthFetcher } : {}),
        ...(options.env !== undefined ? { env: options.env } : {})
      })
      await pluginHost.load()
      const pluginInstaller =
        resolvedPluginsDir !== undefined
          ? new PluginInstaller({
              pluginsDir: resolvedPluginsDir,
              ...(options.pluginsLockFile !== undefined ? { lockFile: options.pluginsLockFile } : {}),
              ...(options.pluginInstallRoots !== undefined ? { installRoots: options.pluginInstallRoots } : {}),
              ...(options.env !== undefined ? { env: options.env } : {})
            })
          : undefined
      const requireInstaller = (): PluginInstaller => {
        if (pluginInstaller === undefined) {
          throw new Error('Plugin installation requires a configured pluginsDir')
        }
        return pluginInstaller
      }
      let distributedRateLimit: DistributedRateLimiter | undefined
      let distributedQuota: DistributedQuotaService | undefined
      if (db !== undefined && options.useDatabaseRateLimit !== false) {
        const counters = new LimitCounterService(db)
        const store = {
          consume: (input: { key: string; delta: number | string; windowMs: number; limit?: number }) =>
            counters.consume(input)
        }
        distributedRateLimit = new DistributedRateLimiter({
          store,
          metrics: telemetry.policySink()
        })
        distributedQuota = new DistributedQuotaService({
          store,
          metrics: telemetry.policySink()
        })
      }
      const ownsTransport = options.transport === undefined
      const transport = options.transport ?? new UndiciTransport(options.upstream ?? {})
      const gatewayOptions: GatewayServiceOptions = {
        snapshotManager,
        transport,
        telemetry,
        policyOptions: {
          telemetry,
          ...(distributedRateLimit !== undefined ? { distributedRateLimit } : {}),
          ...(distributedQuota !== undefined ? { distributedQuota } : {}),
          ...(options.policyOptions ?? {})
        },
        ...(cipher !== undefined ? { cipher } : {}),
        ...(options.appKeyHasher !== undefined ? { appKeyHasher: options.appKeyHasher } : {}),
        ...(options.defaultTimeoutMs !== undefined ? { defaultTimeoutMs: options.defaultTimeoutMs } : {}),
        ...(options.env !== undefined ? { env: options.env } : {}),
        ...(requestLog !== undefined
          ? {
              requestLogWriter: (draft) =>
                requestLog.record(draft as unknown as Parameters<RequestLogService['record']>[0])
            }
          : {}),
        detailWriter: async (entry) => ({ ...(await detailStore.write(entry)) }),
        toolHost: {
          tools: () =>
            pluginHost.tools().map((tool) => ({
              name: tool.name,
              qualifiedName: tool.qualifiedName,
              pluginId: tool.pluginId,
              description: tool.description
            })),
          invokeTool: (name, args) => pluginHost.invokeTool(name, args)
        },
        providerAdapters: {
          resolve: (key) => pluginHost.resolveProviderAdapter(key),
          prepare: (input) =>
            pluginHost.prepareProviderRequest(input.protocol, {
              protocol: input.protocol,
              operation: input.operation,
              provider: input.provider,
              credential: input.credential,
              upstreamProtocol: input.upstreamProtocol,
              request: input.request
            })
        }
      }
      const gateway = new GatewayService(gatewayOptions)
      const debugChannel = new RuntimeDebugChannel(transport)

      const disposers: Array<() => void> = []
      const provide = (name: string, value: unknown): void => {
        const dispose = ctx.provide(name, value)
        if (typeof dispose === 'function') disposers.push(dispose as () => void)
      }
      provide(NEXMUX_RUNTIME_LIVE_SERVICE, {
        snapshot: (input?: Record<string, unknown>) => telemetry.snapshot(input ?? {})
      })
      provide(NEXMUX_RUNTIME_DEBUG_SERVICE, debugChannel)
      provide(NEXMUX_RUNTIME_GATEWAY_SERVICE, {
        snapshotLoaded: () => snapshotManager.currentSnapshot() !== undefined,
        refreshSnapshot: () => {
          snapshotManager.invalidate()
          return snapshotManager.refresh()
        },
        telemetry,
        metrics: () => telemetry.metricsText(),
        observers: dispatcher,
        gateway
      })
      provide(NEXMUX_RUNTIME_PLUGINS_SERVICE, {
        list: () => pluginHost.list(),
        setupSchemas: () => pluginHost.setupSchemas(),
        providerTemplates: () => pluginHost.providerTemplates(),
        providerAdapters: () => pluginHost.providerAdapters(),
        providerAdapterDiagnostics: (
          providers: Array<{ code: string; name?: string | null; protocol: string; adapterId?: string | null; sourceTemplate?: string | null }>
        ) => pluginHost.providerAdapterDiagnostics(providers),
        tools: () => pluginHost.tools(),
        promptSkills: () => pluginHost.promptSkills(),
        renderPromptSkill: (name: string, input: Record<string, unknown>) => pluginHost.renderPromptSkill(name, input),
        invokeTool: (name: string, args: Record<string, unknown>) => pluginHost.invokeTool(name, args),
        setup: (pluginId: string, input: Record<string, unknown>) => pluginHost.setup(pluginId, input),
        authorize: (pluginId: string, input: Record<string, unknown>) => pluginHost.authorize(pluginId, input),
        startOAuth: (pluginId: string, input: Record<string, unknown>) => pluginHost.startOAuth(pluginId, input),
        completeOAuth: (pluginId: string, input: Record<string, unknown>) => pluginHost.completeOAuth(pluginId, input),
        pollDeviceCode: (pluginId: string, input: Record<string, unknown>) => pluginHost.pollDeviceCode(pluginId, input),
        refreshAuth: (pluginId: string, input: Record<string, unknown>) => pluginHost.refreshAuth(pluginId, input),
        revokeAuth: (pluginId: string, input: Record<string, unknown>) => pluginHost.revokeAuth(pluginId, input),
        rotateApiKey: (pluginId: string, input: Record<string, unknown>) => pluginHost.rotateApiKey(pluginId, input),
        setStatus: (pluginId: string, status: 'ENABLED' | 'DISABLED', actorId?: string) =>
          pluginHost.setStatus(pluginId, status, actorId),
        diagnostics: (pluginId?: string) => pluginHost.diagnostics(pluginId),
        lockDiagnostics: () => pluginHost.lockDiagnostics(),
        installPlugin: (source: unknown) => requireInstaller().install(normalizePluginInstallSource(source)),
        upgradePlugin: (pluginId: string, source: unknown) =>
          requireInstaller().upgrade(pluginId, normalizePluginInstallSource(source)),
        uninstallPlugin: async (pluginId: string) => {
          const result = await requireInstaller().uninstall(pluginId)
          if (pluginInstances !== undefined) await pluginInstances.deleteByPlugin(pluginId)
          return result
        },
        reloadPlugins: async () => {
          await pluginHost.load()
          return pluginHost.list()
        }
      })

      if (options.registerRoutes !== false) {
        const api = ctx.get('api') as ApiRegistry
        registerGatewayRoutes(api, gateway, telemetry, options.metricsPath ?? '/metrics')
      }

      return async () => {
        if (timer !== undefined) clearInterval(timer)
        for (const dispose of disposers) dispose()
        // Graceful shutdown: drain observer handlers within the configured window before closing transport.
        await dispatcher.dispose(options.gracefulShutdownMs ?? 5_000).catch(() => false)
        await gateway.dispose()
        if (ownsTransport && transport.close !== undefined) await transport.close().catch(() => undefined)
      }
    }
  }
}

function registerGatewayRoutes(api: ApiRegistry, gateway: GatewayService, telemetry: RuntimeTelemetry, metricsPath: string | false): void {
  const tags = ['nexmux-runtime', 'gateway', 'openai']
  const hooks = {
    access: { type: 'public' as const },
    dataScope: {
      require: 'none' as const,
      reason: 'Gateway endpoints authenticate with AppKey credentials instead of admin sessions'
    },
    responseMode: 'native' as const,
    schema: {}
  }
  const register = (
    id: string,
    method: 'GET' | 'POST',
    path: string,
    summary: string,
    handler: (input: {
      headers: Record<string, string | string[] | undefined>
      body?: unknown
      requestId: string
      requestPath: string
      signal?: AbortSignal
      expectedClientCode?: string
      params?: Record<string, string>
    }) => Promise<GatewayNativeResponse>
  ): void => {
    api.registerSystem({
      id,
      method,
      path,
      summary,
      tags,
      ...hooks,
      handler: (request) => {
        const params = (request.params ?? {}) as Record<string, string>
        const expectedClientCode = typeof params.clientCode === 'string' ? params.clientCode : undefined
        return handler({
          headers: request.headers,
          body: request.body,
          requestId: request.requestId,
          requestPath: path,
          ...(request.signal !== undefined && !request.signal.aborted ? { signal: request.signal } : {}),
          ...(expectedClientCode !== undefined ? { expectedClientCode } : {}),
          params
        })
      }
    })
  }
  register('nexmux.runtime.gateway.models', 'GET', '/v1/models', 'List models available to the AppKey', (input) =>
    gateway.handleModels(input)
  )
  register(
    'nexmux.runtime.gateway.chat-completions',
    'POST',
    '/v1/chat/completions',
    'OpenAI-compatible chat completions',
    (input) => gateway.handleChat(input)
  )
  register('nexmux.runtime.gateway.responses', 'POST', '/v1/responses', 'OpenAI-compatible responses API', (input) =>
    gateway.handleResponses(input)
  )
  register('nexmux.runtime.gateway.messages', 'POST', '/v1/messages', 'Anthropic-compatible messages API', (input) =>
    gateway.handleAnthropic(input)
  )
  register('nexmux.runtime.gateway.embeddings', 'POST', '/v1/embeddings', 'OpenAI-compatible embeddings API', (input) =>
    gateway.handleEmbeddings(input)
  )
  register(
    'nexmux.runtime.gateway.tool-invoke',
    'POST',
    '/v1/tools/:toolId/invoke',
    'Invoke a registered runtime tool with AppKey authorization',
    (input) => gateway.handleToolInvoke(input, decodeURIComponent(input.params?.toolId ?? ''))
  )
  register(
    'nexmux.runtime.gateway.client-models',
    'GET',
    '/gw/:clientCode/v1/models',
    'List models for a named gateway',
    (input) => gateway.handleModels(input)
  )
  register(
    'nexmux.runtime.gateway.client-chat-completions',
    'POST',
    '/gw/:clientCode/v1/chat/completions',
    'OpenAI-compatible chat completions for a named gateway',
    (input) => gateway.handleChat(input)
  )
  register(
    'nexmux.runtime.gateway.client-responses',
    'POST',
    '/gw/:clientCode/v1/responses',
    'OpenAI-compatible responses API for a named gateway',
    (input) => gateway.handleResponses(input)
  )
  register(
    'nexmux.runtime.gateway.client-messages',
    'POST',
    '/gw/:clientCode/v1/messages',
    'Anthropic-compatible messages API for a named gateway',
    (input) => gateway.handleAnthropic(input)
  )
  register(
    'nexmux.runtime.gateway.client-embeddings',
    'POST',
    '/gw/:clientCode/v1/embeddings',
    'OpenAI-compatible embeddings API for a named gateway',
    (input) => gateway.handleEmbeddings(input)
  )
  if (metricsPath !== false) {
    api.registerSystem({
      id: 'nexmux.runtime.gateway.metrics',
      method: 'GET',
      path: metricsPath,
      summary: 'Prometheus metrics for the runtime gateway',
      tags: ['nexmux-runtime', 'gateway', 'metrics'],
      access: { type: 'public' },
      dataScope: { require: 'none', reason: 'Gateway metrics expose aggregate counters without secrets' },
      responseMode: 'native',
      schema: {},
      handler: async () => ({
        statusCode: 200,
        headers: { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' },
        body: await telemetry.metricsText()
      })
    })
  }
}
