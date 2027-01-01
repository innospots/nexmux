import { createNexmuxGatewayApp } from './app.js'

function ensureDevKeys(): void {
  process.env.COMLINO_MASTER_KEY ??= Buffer.alloc(32, 11).toString('base64')
  process.env.ADMIN_AUTH_KEY ??= Buffer.alloc(32, 12).toString('base64')
}

async function main(): Promise<void> {
  ensureDevKeys()
  const app = await createNexmuxGatewayApp({ listen: true, profile: 'dev' })
  await app.start()
  const config = (app.ctx.get('config') as { config: { server?: { host: string; port: number } } }).config
  const consoleUrl = process.env.NEXMUX_CONSOLE_URL ?? 'http://127.0.0.1:8082'
  console.log(
    `Nexmux Gateway: http://${config.server?.host ?? '0.0.0.0'}:${config.server?.port ?? 8083} (snapshot: ${consoleUrl})`
  )
  const shutdown = async (): Promise<void> => {
    await app.stop()
    process.exit(0)
  }
  process.on('SIGINT', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())
}

main().catch((error: Error) => {
  console.error(`Failed to start Nexmux Gateway: ${error.message}`)
  process.exit(1)
})
