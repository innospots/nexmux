import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ADMIN_OPERATION_ENTITIES,
  adminCapabilities,
  adminContributionSource,
  adminRealmEntities,
  createAdminComponents,
  createAdminOperationsComponents
} from '@comlino/admin'
import { consoleEntities, resolveConsoleCapabilities } from '@comlino/console'
import { loadApplicationConfig, ConfigService, type AppProfile } from '@comlino/core/config'
import { ComlinoApplication, type ComlinoComponentDefinition } from '@comlino/core/runtime'
import { loadDeployment, loadPackageResourceCatalogs } from '@comlino/extensions'
import { apiComponent, httpComponent } from '@comlino/service'
import { webComponent } from '@comlino/web'
import { shellSystemRoutesComponent } from './system-routes.js'
import { NEXMUX_SERVICE_AUTH_SERVICE, nexmuxServiceAuthComponent } from './service-auth.js'
import { createNexmuxRuntimeComponent, type NexmuxRuntimeComponentOptions } from '@nexmux/nm-runtime'

/** Application root (`apps/console`), independent of the process working directory. */
export const appRoot = fileURLToPath(new URL('../..', import.meta.url))

export interface NexmuxConsoleOptions {
  /** Start the HTTP listener; tests pass false and use Fastify inject. */
  listen?: boolean
  /** Load enabled extensions from the artifact store; tests may disable it. */
  loadExtensions?: boolean
  /** Serve the built client bundle from this process (production). */
  serveClient?: boolean
  /** Development-only connect middleware (Vite HMR) on the same listener. */
  middleware?: import('@comlino/service').HttpComponentOptions['middleware']
  /** Override configuration profile (tests use dev with a temporary SQLite file). */
  profile?: AppProfile
  /** Deep-merged configuration overrides (tests / embedding). */
  configOverrides?: Record<string, unknown>
  /** Runtime component overrides (tests inject deterministic transports/snapshots). */
  runtime?: Partial<NexmuxRuntimeComponentOptions>
  /** Mount `/v1/**` runtime gateway routes inside Console (default true; single-app deployment). */
  embedRuntime?: boolean
}

/**
 * Nexmux Console composition root.
 *
 * Management application: Comlino Admin preset, Pactor host, enabled
 * extensions (`nexmux.core` + `nexmux.console`) and the embedded nm-runtime
 * mount (gateway `/v1/**`, debug channel, live telemetry, plugin registry).
 * Set `embedRuntime: false` when deploying the standalone gateway app only.
 */
export async function createNexmuxConsoleApp(options: NexmuxConsoleOptions = {}): Promise<ComlinoApplication> {
  const config = await loadApplicationConfig({
    root: appRoot,
    ...(options.profile !== undefined ? { profile: options.profile } : {}),
    ...(options.configOverrides !== undefined ? { overrides: options.configOverrides } : {})
  })
  const deployment =
    options.loadExtensions === false
      ? undefined
      : await loadDeployment({
          root: appRoot,
          target: 'admin',
          database: config.database?.driver ?? 'sqlite',
          frameworkVersion: '0.5.1',
          allowUnsigned: config.application.profile !== 'prod',
          ...(config.extensionsRoot !== undefined ? { storeRoot: config.extensionsRoot } : {}),
          ...(config.extensionsFile !== undefined ? { desiredPath: config.extensionsFile } : {}),
          ...(config.lockFile !== undefined ? { lockPath: config.lockFile } : {}),
          verifyLock: config.application.profile === 'prod'
        })

  const clientRoot = config.web?.clientRoot
  if (options.serveClient === true) {
    if (clientRoot === undefined) {
      throw new Error('serveClient requires web.clientRoot in the application config')
    }
    if (!existsSync(join(clientRoot, 'index.html'))) {
      throw new Error(`Client bundle missing at ${clientRoot}; run "pnpm build" first`)
    }
  }

  const { catalogs: resourceCatalogs } = await loadPackageResourceCatalogs({ root: appRoot, includeDependencies: true })
  const applicationId = config.application.id
  const capabilities = adminCapabilities({ workspace: false, project: false })
  const resolvedCapabilities = resolveConsoleCapabilities(capabilities)
  const consoleComponents = createAdminComponents({
    applicationId,
    capabilities
  })
  const requiredServices = ['identity', 'iam', 'tenants', 'navigation', 'dictionaries', 'settings', 'audit']
  if (resolvedCapabilities.tenantProfile) requiredServices.push('tenantProfiles')
  const presetComponents: ComlinoComponentDefinition[] = [
    ...consoleComponents,
    ...createAdminOperationsComponents({ applicationId }),
    apiComponent(),
    webComponent(deployment?.moduleDigests !== undefined ? { moduleDigests: deployment.moduleDigests } : {}),
    nexmuxServiceAuthComponent(),
    httpComponent({
      listen: options.listen ?? true,
      multipart: true,
      authService: NEXMUX_SERVICE_AUTH_SERVICE,
      after: ['nexmuxServiceAuth', 'web', 'adminEndpoints', ...requiredServices, 'operations', 'nexmux.runtime.gateway'],
      authorizationService: 'iam',
      auditService: 'audit',
      ...(options.serveClient === true && clientRoot !== undefined
        ? { static: { root: clientRoot, spa: true, index: 'index.html' } }
        : {}),
      ...(options.middleware !== undefined ? { middleware: options.middleware } : {})
    })
  ]
  const presetEntities = [...consoleEntities('admin', adminRealmEntities, capabilities), ...ADMIN_OPERATION_ENTITIES]
  const presetSource = adminContributionSource(capabilities, resourceCatalogs)

  const workspaceRoot = resolve(appRoot, '..', '..')
  const runtimeComponent = createNexmuxRuntimeComponent({
    useLocalDatabaseSnapshot: true,
    registerRoutes: options.embedRuntime !== false,
    pluginsDir: process.env.NEXMUX_PLUGINS_DIR ?? resolve(workspaceRoot, 'plugins'),
    ...(options.runtime ?? {})
  })
  const components: ComlinoComponentDefinition[] = [
    ...presetComponents,
    ...(deployment?.components ?? []),
    runtimeComponent,
    shellSystemRoutesComponent()
  ]

  return new ComlinoApplication({
    applicationId: config.application.id,
    realm: 'admin',
    target: 'admin',
    config: new ConfigService(config, appRoot),
    sources: [presetSource, ...(deployment?.sources ?? [])],
    components,
    core: {
      database: { entities: presetEntities }
    }
  })
}
