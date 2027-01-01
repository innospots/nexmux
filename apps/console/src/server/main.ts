import { createNexmuxConsoleApp } from './app.js'
import { bootstrapNexmuxAdmin } from './bootstrap.js'
import { startNexmuxJobs } from './jobs.js'

/** Production entry: API, Pactor host and built SPA on one listener (no startup migration). */
async function main(): Promise<void> {
  const app = await createNexmuxConsoleApp({ listen: true, serveClient: true })
  await app.start()
  await bootstrapNexmuxAdmin(app, { dev: false })
  const jobs = startNexmuxJobs(app)

  const config = (app.ctx.get('config') as { config: { server?: { host: string; port: number } } }).config
  console.log(`Nexmux Console: http://${config.server?.host ?? '127.0.0.1'}:${config.server?.port ?? 8082}`)

  const shutdown = async (): Promise<void> => {
    jobs.stop()
    await app.stop()
    process.exit(0)
  }
  process.on('SIGINT', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())
}

main().catch((error: Error) => {
  console.error(`Failed to start Nexmux Console: ${error.message}`)
  process.exit(1)
})
