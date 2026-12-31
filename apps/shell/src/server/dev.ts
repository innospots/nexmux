import { createServer } from 'vite'
import { createNexmuxShellApp } from './app.js'

type Next = (error?: unknown) => void
type Middleware = (request: unknown, response: unknown, next: Next) => void

/** Development entry: API, Pactor host and Vite HMR on one port (8082). */
async function main(): Promise<void> {
  let viteMiddleware: Middleware | undefined
  const delegate: Middleware = (request, response, next) => {
    if (!viteMiddleware) {
      next()
      return
    }
    viteMiddleware(request, response, next)
  }

  const app = await createNexmuxShellApp({ listen: true, middleware: [delegate] })
  await app.start()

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

  console.log(`Nexmux dev: http://${listenHost}:${config.server?.port ?? 8082}`)

  const shutdown = async (): Promise<void> => {
    await vite.close().catch(() => undefined)
    await app.stop()
    process.exit(0)
  }
  process.on('SIGINT', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())
}

main().catch((error: Error) => {
  console.error(`Failed to start Nexmux dev: ${error.message}`)
  process.exit(1)
})
