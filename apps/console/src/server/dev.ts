import { createServer } from 'vite'
import { createNexmuxConsoleApp } from './app.js'
import { bootstrapNexmuxAdmin } from './bootstrap.js'
import { migrateNexmuxDatabase } from './migrate.js'
import { startNexmuxJobs } from './jobs.js'

type Next = (error?: unknown) => void
type Middleware = (request: unknown, response: unknown, next: Next) => void

function ensureDevKeys(): void {
  process.env.COMLINO_MASTER_KEY ??= Buffer.alloc(32, 11).toString('base64')
  process.env.ADMIN_AUTH_KEY ??= Buffer.alloc(32, 12).toString('base64')
}

/** Development entry: migrate local SQLite, then API + Pactor host + Vite HMR on one port. */
async function main(): Promise<void> {
  ensureDevKeys()
  const migration = await migrateNexmuxDatabase({ profile: 'dev' })
  console.log(`Database migrated: baseline=${migration.baseline} applied=${migration.applied} skipped=${migration.skipped}`)
  let viteMiddleware: Middleware | undefined
  const isBackendPath = (request: unknown): boolean => {
    const rawUrl = (request as { url?: string } | undefined)?.url ?? ''
    const path = rawUrl.split('?')[0] ?? ''
    return (
      path === '/api' ||
      path.startsWith('/api/') ||
      path === '/v1' ||
      path.startsWith('/v1/') ||
      path === '/gw' ||
      path.startsWith('/gw/') ||
      path === '/metrics' ||
      path === '/healthz' ||
      path === '/readyz' ||
      path.startsWith('/openapi') ||
      path.startsWith('/docs')
    )
  }
  const delegate: Middleware = (request, response, next) => {
    if (!viteMiddleware || isBackendPath(request)) {
      next()
      return
    }
    viteMiddleware(request, response, next)
  }

  const app = await createNexmuxConsoleApp({ listen: true, middleware: [delegate], profile: 'dev' })
  await app.start()
  await bootstrapNexmuxAdmin(app, { dev: true })
  const jobs = startNexmuxJobs(app)

  const config = (app.ctx.get('config') as { config: { server?: { host: string; port: number } } }).config
  const listenHost = config.server?.host ?? '0.0.0.0'
  const http = app.ctx.get('http') as { httpServer: import('node:http').Server }
  const vite = await createServer({
    appType: 'spa',
    server: {
      middlewareMode: true,
      ws: { server: http.httpServer },
      host: listenHost
    }
  })
  viteMiddleware = vite.middlewares as unknown as Middleware

  console.log(`Nexmux Console dev: http://${listenHost}:${config.server?.port ?? 8082} (dev login: admin / pactor123)`)

  const shutdown = async (): Promise<void> => {
    jobs.stop()
    await vite.close().catch(() => undefined)
    await app.stop()
    process.exit(0)
  }
  process.on('SIGINT', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())
}

main().catch((error: Error) => {
  console.error(`Failed to start Nexmux Console dev: ${error.message}`)
  process.exit(1)
})
