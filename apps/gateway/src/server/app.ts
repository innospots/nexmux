import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from 'cordis'
import { ConfigService, loadApplicationConfig, type AppProfile } from '@comlino/core/config'
import { ComlinoApplication, type ComlinoComponentDefinition } from '@comlino/core/runtime'
import type { DatabaseService } from '@comlino/core/database'
import { apiComponent, httpComponent, type ApiRegistry, type AuthorizationPort, type AuthProvider } from '@comlino/service'
import { NEXMUX_ENTITIES } from '@nexmux/nm-core'
import {
  NEXMUX_RUNTIME_PRINCIPAL,
  createNexmuxRuntimeComponent,
  mintNexmuxServiceToken,
  type GatewayPolicyOptions,
  type SnapshotSource,
  type UpstreamTransport
} from '@nexmux/nm-runtime'

export const appRoot = fileURLToPath(new URL('../..', import.meta.url))

export interface NexmuxGatewayOptions {
  listen?: boolean
  profile?: AppProfile
  configOverrides?: Record<string, unknown>
  /** Console base URL used to fetch /api/internal/config/snapshot. */
  consoleUrl?: string
  /** Application id expected in service tokens (the console app id). */
  consoleAppId?: string
  /** Static service token or async provider. Defaults to a short-lived minted token. */
  serviceToken?: string | (() => Promise<string> | string)
  /** Explicit snapshot source (tests). */
  snapshotSource?: SnapshotSource
  transport?: UpstreamTransport
  snapshotRefreshMs?: number
  pluginsDir?: string
  policyOptions?: GatewayPolicyOptions
  disableRequestLog?: boolean
  detailLogDir?: string
}

const denyAllAuthorization: AuthorizationPort = {
  authorize: async () => {
    throw new Error('Gateway routes are AppKey-authenticated; admin resource authorization is disabled')
  }
}

const anonymousAuthProvider: AuthProvider = {
  authenticate: async () => undefined
}

function gatewaySystemRoutes(): ComlinoComponentDefinition {
  return {
    id: 'nexmux.gateway.system-routes',
    inject: ['api'],
    apply(ctx: Context) {
      const api = ctx.get('api') as ApiRegistry
      api.registerSystem({
        id: 'nexmux.gateway.healthz',
        method: 'GET',
        path: '/healthz',
        access: { type: 'public' },
        responseMode: 'native',
        handler: () => ({ statusCode: 200, body: { status: 'ok' } })
      })
      api.registerSystem({
        id: 'nexmux.gateway.readyz',
        method: 'GET',
        path: '/readyz',
        access: { type: 'public' },
        responseMode: 'native',
        handler: async () => {
          const runtime = ctx.get('nexmux.runtime.gateway') as { snapshotLoaded?: () => boolean } | undefined
          const snapshotLoaded = runtime?.snapshotLoaded?.() === true
          let database: boolean | null = null
          try {
            const db = ctx.get('database') as DatabaseService | undefined
            if (db !== undefined) database = await db.checkConnection()
          } catch {
            database = false
          }
          const ready = snapshotLoaded && database !== false
          return {
            statusCode: ready ? 200 : 503,
            body: { status: ready ? 'ready' : 'not_ready', checks: { snapshot: snapshotLoaded, database } }
          }
        }
      })
    }
  }
}

/** Compose the standalone Nexmux Gateway data-plane application (nm-runtime + HTTP snapshot). */
export async function createNexmuxGatewayApp(options: NexmuxGatewayOptions = {}): Promise<ComlinoApplication> {
  const config = await loadApplicationConfig({
    root: appRoot,
    ...(options.profile !== undefined ? { profile: options.profile } : {}),
    ...(options.configOverrides !== undefined ? { overrides: options.configOverrides } : {})
  })
  const consoleUrl = options.consoleUrl ?? process.env.NEXMUX_CONSOLE_URL ?? 'http://127.0.0.1:8082'
  const consoleAppId = options.consoleAppId ?? process.env.NEXMUX_CONSOLE_APP_ID ?? 'nexmux-console'
  const staticToken = process.env.NEXMUX_SERVICE_TOKEN
  const tokenOption =
    options.serviceToken ??
    (staticToken !== undefined && staticToken.trim() !== ''
      ? staticToken
      : () => mintNexmuxServiceToken({ subject: NEXMUX_RUNTIME_PRINCIPAL, applicationId: consoleAppId }))
  const workspaceRoot = resolve(appRoot, '..', '..')

  const runtimeComponent = createNexmuxRuntimeComponent({
    ...(options.snapshotSource !== undefined
      ? { snapshotSource: options.snapshotSource }
      : { snapshotUrl: consoleUrl, snapshotToken: tokenOption }),
    ...(options.transport !== undefined ? { transport: options.transport } : {}),
    snapshotRefreshMs: options.snapshotRefreshMs ?? 15_000,
    pluginsDir: options.pluginsDir ?? process.env.NEXMUX_PLUGINS_DIR ?? resolve(workspaceRoot, 'plugins'),
    registerRoutes: true,
    metricsPath: '/metrics',
    ...(options.policyOptions !== undefined ? { policyOptions: options.policyOptions } : {}),
    ...(options.disableRequestLog !== undefined ? { disableRequestLog: options.disableRequestLog } : {}),
    ...(options.detailLogDir !== undefined ? { detailLogDir: options.detailLogDir } : {})
  })

  const components: ComlinoComponentDefinition[] = [
    apiComponent(),
    runtimeComponent,
    gatewaySystemRoutes(),
    httpComponent({
      listen: options.listen ?? true,
      authProvider: anonymousAuthProvider,
      authorizationPort: denyAllAuthorization,
      after: ['nexmux.runtime.gateway']
    })
  ]

  return new ComlinoApplication({
    applicationId: config.application.id,
    realm: 'admin',
    target: 'admin',
    config: new ConfigService(config, appRoot),
    components,
    core: {
      database: { entities: [...NEXMUX_ENTITIES] }
    }
  })
}
