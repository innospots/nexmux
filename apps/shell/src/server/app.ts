import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadApplicationConfig, ConfigService } from '@comlino/core/config'
import { ComlinoApplication, type ComlinoComponentDefinition } from '@comlino/core/runtime'
import { loadDeployment } from '@comlino/extensions'
import { apiComponent, DefaultDenyAuthorizationPort, httpComponent } from '@comlino/service'
import type { HttpComponentOptions } from '@comlino/service'
import { webComponent } from '@comlino/web'
import { i18nComponent, loggingComponent } from './minimal-core.js'
import { sqliteBaselineComponent } from './sqlite-baseline.js'

/** Application root (`apps/shell`), independent of the process working directory. */
export const appRoot = fileURLToPath(new URL('../..', import.meta.url))

export interface NexmuxShellOptions {
  /** Start the HTTP listener; tests pass false and use Fastify inject. */
  listen?: boolean
  /** Load enabled extensions from the artifact store; tests may disable it. */
  loadExtensions?: boolean
  /** Serve the built client bundle from this process (production). */
  serveClient?: boolean
  /** Development-only connect middleware (Vite HMR) on the same listener. */
  middleware?: HttpComponentOptions['middleware']
}

/**
 * Minimal Nexmux shell composition root.
 *
 * No database, no IAM, no security preset: `coreServices` is disabled and only
 * logging + i18n are mounted manually. Pages, client extensions and mock APIs
 * arrive from the enabled `nexmux.console` extension artifact.
 */
export async function createNexmuxShellApp(options: NexmuxShellOptions = {}): Promise<ComlinoApplication> {
  const config = await loadApplicationConfig({ root: appRoot })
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

  const components: ComlinoComponentDefinition[] = [
    loggingComponent(),
    i18nComponent(),
    ...(config.database !== undefined ? [sqliteBaselineComponent()] : []),
    ...(deployment?.components ?? []),
    apiComponent(),
    webComponent({
      ...(deployment?.moduleDigests !== undefined ? { moduleDigests: deployment.moduleDigests } : {})
    }),
    httpComponent({
      listen: options.listen ?? true,
      after: ['web'],
      authorizationPort: new DefaultDenyAuthorizationPort(),
      ...(options.serveClient === true && clientRoot !== undefined
        ? { static: { root: clientRoot, spa: true, index: 'index.html' } }
        : {}),
      ...(options.middleware !== undefined ? { middleware: options.middleware } : {})
    })
  ]

  // Core technical services stay disabled: no DB/security/scheduler/storage.
  // `logging`, `i18n` and `readiness` are the only services required above.
  return new ComlinoApplication({
    applicationId: config.application.id,
    realm: 'admin',
    target: 'admin',
    config: new ConfigService(config, appRoot),
    coreServices: false,
    sources: deployment?.sources ?? [],
    components
  })
}
