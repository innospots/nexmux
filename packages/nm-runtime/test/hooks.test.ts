import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { stringify } from 'yaml'
import { PluginHost, PluginHostError } from '../src/index.js'

const tempDirs: string[] = []

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function writeHooksPlugin(root: string): string {
  const dir = join(root, 'flaky-hooks')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'manifest.yaml'),
    stringify({
      schemaVersion: '1.0',
      id: 'flaky-hooks',
      name: 'Flaky Hooks',
      version: '1.0.0',
      kind: 'tools',
      entry: './plugin.mjs',
      capabilities: ['tools', 'monitors', 'middleware']
    })
  )
  writeFileSync(
    join(dir, 'plugin.mjs'),
    `export function tools() {
  return [
    { name: 'healthy_tool', inputSchema: { type: 'object', properties: {} }, handler: () => ({ ok: true }) },
    { name: 'flaky_tool', inputSchema: { type: 'object', properties: {} }, handler: () => { throw new Error('tool boom') } },
    { name: 'slow_tool', inputSchema: { type: 'object', properties: {} }, handler: () => new Promise(() => {}) }
  ]
}
export function hooks() {
  return [
    { kind: 'monitor', event: 'onUsage', name: 'failing-monitor', handler: () => { throw new Error('monitor boom') } },
    { kind: 'middleware', event: 'onRequest', name: 'slow-middleware', handler: () => new Promise(() => {}) },
    { kind: 'middleware', event: 'onRequest', name: 'healthy-middleware', priority: 10, handler: (input) => ({ patched: true, input }) }
  ]
}
`
  )
  return dir
}

describe('Plugin hook isolation and circuit breaker', () => {
  it('isolates monitor/middleware failures and timeouts without affecting core tools', async () => {
    const root = tempDir('nexmux-hooks-')
    writeHooksPlugin(root)
    const host = new PluginHost({
      pluginsDir: root,
      verifyLock: false,
      hookTimeoutMs: 30,
      hookFailureThreshold: 2,
      hookCooldownMs: 1_000
    })
    await host.load()
    expect(host.hooks('monitor', 'onUsage')).toMatchObject([{ pluginId: 'flaky-hooks', kind: 'monitor', event: 'onUsage', name: 'failing-monitor' }])
    expect(host.hooks('middleware', 'onRequest')).toHaveLength(2)

    const monitorResults = await host.runHooks('monitor', 'onUsage', { tokens: 10 })
    expect(monitorResults).toHaveLength(1)
    expect(monitorResults[0]).toMatchObject({ pluginId: 'flaky-hooks', kind: 'monitor', name: 'failing-monitor', ok: false })
    expect(monitorResults[0]?.error).toContain('monitor boom')

    // Healthy hook still runs first (priority 10) while slow middleware times out in isolation.
    const middlewareResults = await host.runHooks('middleware', 'onRequest', { path: '/v1/chat/completions' })
    expect(middlewareResults).toHaveLength(2)
    expect(middlewareResults[0]).toMatchObject({ name: 'healthy-middleware', ok: true, result: { patched: true, input: { path: '/v1/chat/completions' } } })
    expect(middlewareResults[1]).toMatchObject({ name: 'slow-middleware', ok: false })
    expect(middlewareResults[1]?.error).toContain('timed out')

    // Core tools continue to work despite hook failures.
    expect(await host.invokeTool('healthy_tool', {})).toEqual({ ok: true })

    // Trigger the circuit breaker on the failing monitor hook.
    await host.runHooks('monitor', 'onUsage', {})
    expect(host.hookStats('flaky-hooks').find((item) => item.hook.endsWith('failing-monitor'))).toMatchObject({
      circuitOpen: true,
      failures: 2,
      invocations: 2
    })
    const openResult = await host.runHooks('monitor', 'onUsage', {})
    expect(openResult[0]).toMatchObject({ ok: false })
    expect(openResult[0]?.error).toContain('disabled after repeated failures')
    expect(host.hookStats('flaky-hooks').find((item) => item.hook.endsWith('failing-monitor'))).toMatchObject({ rejections: 1 })
    // Diagnostics expose hook stats and hook descriptors.
    const diagnostics = (await host.diagnostics('flaky-hooks')) as {
      plugins: Array<{ hooks: unknown[]; hookStats: Array<{ circuitOpen: boolean }>; diagnostics: { hookStats: Array<{ circuitOpen: boolean }> } | null }>
    }
    expect(diagnostics.plugins[0]?.hooks).toHaveLength(3)
    expect(diagnostics.plugins[0]?.hookStats.some((item) => item.circuitOpen)).toBe(true)
    expect(JSON.stringify(diagnostics.plugins[0]?.diagnostics ?? {})).not.toContain('boom')

    expect(host.resetHookCircuit('flaky-hooks')).toBe(1)
    expect(host.hookStats('flaky-hooks').every((item) => !item.circuitOpen)).toBe(true)
  })

  it('enforces tool timeouts and circuit-breaks repeatedly failing tools while keeping healthy tools available', async () => {
    const root = tempDir('nexmux-hooks-tools-')
    writeHooksPlugin(root)
    const host = new PluginHost({
      pluginsDir: root,
      verifyLock: false,
      hookTimeoutMs: 25,
      hookFailureThreshold: 2,
      hookCooldownMs: 5_000
    })
    await host.load()

    const timedOut = await host.invokeTool('slow_tool', {}).catch((error: unknown) => error)
    expect(timedOut).toSatisfy((error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_HOOK_TIMEOUT')
    expect(await host.invokeTool('healthy_tool', {})).toEqual({ ok: true })

    const first = await host.invokeTool('flaky_tool', {}).catch((error: unknown) => error)
    expect(first).toBeInstanceOf(Error)
    expect((first as Error).message).toBe('tool boom')
    expect(await host.invokeTool('healthy_tool', {})).toEqual({ ok: true })
    const second = await host.invokeTool('flaky_tool', {}).catch((error: unknown) => error)
    expect((second as Error).message).toBe('tool boom')
    const third = await host.invokeTool('flaky_tool', {}).catch((error: unknown) => error)
    expect(third).toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_HOOK_CIRCUIT_OPEN'
    )
    const toolStats = host.hookStats('flaky-hooks').find((item) => item.hook === 'tool:flaky_tool')
    expect(toolStats).toMatchObject({ invocations: 2, failures: 2, rejections: 1, circuitOpen: true })
    const slowStats = host.hookStats('flaky-hooks').find((item) => item.hook === 'tool:slow_tool')
    expect(slowStats).toMatchObject({ timeouts: 1, failures: 1, circuitOpen: false })
    // Unrelated healthy tool remains unaffected by another tool's timeout/circuit.
    expect(await host.invokeTool('healthy_tool', {})).toEqual({ ok: true })
  })
})
