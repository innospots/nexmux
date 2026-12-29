import { createNexmuxShellApp } from './app.js'

/** Production entry: API, Pactor host and the built SPA on one listener. */
async function main(): Promise<void> {
  const app = await createNexmuxShellApp({ listen: true, serveClient: true })
  await app.start()

  const config = (app.ctx.get('config') as { config: { server?: { host: string; port: number } } }).config
  console.log(`Nexmux: http://${config.server?.host ?? '127.0.0.1'}:${config.server?.port ?? 8082}`)

  const shutdown = async (): Promise<void> => {
    await app.stop()
    process.exit(0)
  }
  process.on('SIGINT', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())
}

main().catch((error: Error) => {
  console.error(`Failed to start Nexmux: ${error.message}`)
  process.exit(1)
})
