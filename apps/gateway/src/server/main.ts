import { createNexmuxGatewayApp } from './app.js'

async function main(): Promise<void> {
  const app = await createNexmuxGatewayApp({ listen: true })
  await app.start()
  const config = (app.ctx.get('config') as { config: { server?: { host: string; port: number } } }).config
  console.log(`Nexmux Gateway: http://${config.server?.host ?? '0.0.0.0'}:${config.server?.port ?? 8083}`)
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
