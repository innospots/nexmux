import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { stringify } from 'yaml'
import { PluginHost, PluginHostError, PluginInstallError, PluginInstaller } from '../src/index.js'

const tempDirs: string[] = []

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function writePluginSource(root: string, options: { id?: string; version: string; marker: string; dirName?: string }): string {
  const dir = join(root, options.dirName ?? `acme-${options.version}`)
  mkdirSync(dir, { recursive: true })
  const id = options.id ?? 'acme-tool'
  writeFileSync(
    join(dir, 'manifest.yaml'),
    stringify({
      schemaVersion: '1.0',
      id,
      name: 'Acme Tool',
      version: options.version,
      description: 'Installed test plugin',
      kind: 'tools',
      entry: './plugin.mjs',
      capabilities: ['tools'],
      configSchema: {
        type: 'object',
        additionalProperties: false,
        properties: { greeting: { type: 'string', default: 'hello' } }
      }
    })
  )
  writeFileSync(
    join(dir, 'plugin.mjs'),
    `export function tools(context) {
  return [{
    name: 'acme_ping',
    description: 'Ping installed plugin',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    outputSchema: { type: 'object', required: ['version', 'marker', 'greeting'], properties: { version: { type: 'string' }, marker: { type: 'string' }, greeting: { type: 'string' } } },
    handler() { return { version: '${options.version}', marker: '${options.marker}', greeting: context.config.greeting ?? 'hello' } }
  }]
}
`
  )
  return dir
}

describe('PluginInstaller lifecycle', () => {
  it('installs, upgrades, detects lock drift, reloads and uninstalls content-addressed plugins', async () => {
    const root = tempDir('nexmux-installer-')
    const sourcesRoot = join(root, 'sources')
    const pluginsDir = join(root, 'plugins')
    mkdirSync(sourcesRoot, { recursive: true })
    mkdirSync(pluginsDir, { recursive: true })
    const installer = new PluginInstaller({ pluginsDir, installRoots: [sourcesRoot], env: {} })
    const v1Source = writePluginSource(sourcesRoot, { version: '1.0.0', marker: 'v1' })
    const v2Source = writePluginSource(sourcesRoot, { version: '2.0.0', marker: 'v2' })

    const installed = await installer.install({ type: 'local', path: v1Source })
    expect(installed).toMatchObject({ pluginId: 'acme-tool', name: 'Acme Tool', version: '1.0.0', action: 'installed', restartRequired: true })
    expect(installed.digest).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(installed.artifactPath).toContain(`.artifacts`)
    const lockAfterInstall = readFileSync(join(pluginsDir, 'plugins.lock.yaml'), 'utf8')
    expect(lockAfterInstall).toContain('id: acme-tool')
    expect(lockAfterInstall).toContain(installed.digest)

    const hostV1 = new PluginHost({ pluginsDir, verifyLock: true })
    await hostV1.load()
    expect(hostV1.list()).toMatchObject([{ id: 'acme-tool', version: '1.0.0', status: 'LOADED', error: null }])
    expect(hostV1.lockDiagnostics()).toMatchObject({ verified: true, drift: [], entries: [{ id: 'acme-tool', status: 'MATCH' }] })
    await hostV1.setup('acme-tool', { config: { greeting: 'hi' } })
    expect(await hostV1.invokeTool('acme-tool:acme_ping', {})).toMatchObject({ version: '1.0.0', marker: 'v1', greeting: 'hi' })

    // Re-installing the same artifact is a no-op.
    const unchanged = await installer.install({ type: 'local', path: v1Source })
    expect(unchanged).toMatchObject({ action: 'unchanged', restartRequired: false, version: '1.0.0' })

    // Upgrade replaces the on-disk artifact and lock; the already-loaded host keeps running v1 until reload/restart.
    const upgraded = await installer.upgrade('acme-tool', { type: 'local', path: v2Source })
    expect(upgraded).toMatchObject({ pluginId: 'acme-tool', version: '2.0.0', action: 'upgraded', previousVersion: '1.0.0', restartRequired: true })
    expect(upgraded.digest).not.toBe(installed.digest)
    expect(await hostV1.invokeTool('acme-tool:acme_ping', {})).toMatchObject({ version: '1.0.0', marker: 'v1' })
    const hostV2 = new PluginHost({ pluginsDir, verifyLock: true })
    await hostV2.load()
    expect(hostV2.list()).toMatchObject([{ id: 'acme-tool', version: '2.0.0', status: 'LOADED' }])
    expect(await hostV2.invokeTool('acme-tool:acme_ping', {})).toMatchObject({ version: '2.0.0', marker: 'v2' })

    // Multi-node drift: a modified artifact and a missing locked plugin are reported.
    writeFileSync(join(pluginsDir, 'acme-tool', 'plugin.mjs'), "export function tools() { return [{ name: 'tampered', handler: () => ({}) }] }\n")
    const driftedHost = new PluginHost({ pluginsDir, verifyLock: true })
    await driftedHost.load()
    expect(driftedHost.list()).toMatchObject([{ id: 'acme-tool', status: 'ERROR' }])
    expect(driftedHost.list()[0]?.error).toContain('digest mismatch')
    const drift = driftedHost.lockDiagnostics()
    expect(drift).toMatchObject({
      verified: false,
      drift: [{ id: 'acme-tool', status: 'MISMATCH' }],
      entries: [{ id: 'acme-tool', status: 'MISMATCH' }]
    })
    expect(drift.entries[0]?.actualDigest).not.toBe(drift.entries[0]?.lockedDigest)

    // Uninstalled plugin removes artifact, lock entry and instance rows, leaving a clean verified lock.
    const uninstalled = await installer.uninstall('acme-tool')
    expect(uninstalled).toMatchObject({ pluginId: 'acme-tool', removed: true, restartRequired: true })
    const hostAfterUninstall = new PluginHost({ pluginsDir, verifyLock: true })
    await hostAfterUninstall.load()
    expect(hostAfterUninstall.list()).toEqual([])
    expect(hostAfterUninstall.lockDiagnostics()).toMatchObject({ verified: true, drift: [], entries: [] })
    await expect(installer.uninstall('acme-tool')).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginInstallError && error.code === 'PLUGIN_NOT_FOUND'
    )

    // An unlocked directory appears as UNLOCKED drift for downstream nodes.
    writePluginSource(pluginsDir, { id: 'unlocked-plugin', dirName: 'unlocked-plugin', version: '1.0.0', marker: 'u' })
    const unlockedHost = new PluginHost({ pluginsDir, verifyLock: true })
    await unlockedHost.load()
    expect(unlockedHost.list()).toMatchObject([{ id: 'unlocked-plugin', status: 'ERROR' }])
    expect(unlockedHost.lockDiagnostics()).toMatchObject({ verified: false, drift: [{ id: 'unlocked-plugin', status: 'UNLOCKED' }] })
  })

  it('enforces local whitelist, pinned npm/git versions and manifest validation', async () => {
    const root = tempDir('nexmux-installer-security-')
    const allowed = join(root, 'allowed')
    const outside = join(root, 'outside')
    const pluginsDir = join(root, 'plugins')
    mkdirSync(allowed, { recursive: true })
    mkdirSync(outside, { recursive: true })
    mkdirSync(pluginsDir, { recursive: true })
    writePluginSource(outside, { version: '1.0.0', marker: 'bad' })
    const installer = new PluginInstaller({ pluginsDir, installRoots: [allowed], env: {} })

    await expect(installer.install({ type: 'local', path: outside })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginInstallError && error.code === 'PLUGIN_INSTALL_PATH_DENIED'
    )
    await expect(installer.install({ type: 'local', path: join(allowed, '..', 'outside') })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginInstallError && error.code === 'PLUGIN_INSTALL_PATH_DENIED'
    )
    await expect(installer.install({ type: 'local', path: join(allowed, 'missing') })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginInstallError && error.code === 'PLUGIN_INSTALL_SOURCE_INVALID'
    )
    await expect(installer.install({ type: 'npm', package: 'acme-plugin', version: '^1.0.0' })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginInstallError && error.code === 'PLUGIN_INSTALL_SOURCE_INVALID'
    )
    await expect(installer.install({ type: 'npm', package: 'acme-plugin', version: 'latest' })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginInstallError && error.code === 'PLUGIN_INSTALL_SOURCE_INVALID'
    )
    await expect(installer.install({ type: 'git', url: 'https://example.com/acme/plugin.git', ref: 'main' })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginInstallError && error.code === 'PLUGIN_INSTALL_SOURCE_INVALID'
    )
    await expect(installer.install({ type: 'git', url: 'file:///tmp/repo', ref: '0123456789abcdef0123456789abcdef01234567' })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginInstallError && error.code === 'PLUGIN_INSTALL_SOURCE_INVALID'
    )
    await expect(installer.install({ type: 'unknown' })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginInstallError && error.code === 'PLUGIN_INSTALL_SOURCE_INVALID'
    )

    // Invalid manifest id inside an allowed source.
    const bad = join(allowed, 'bad-manifest')
    mkdirSync(bad, { recursive: true })
    writeFileSync(join(bad, 'manifest.yaml'), stringify({ id: 'Bad_ID', name: 'Bad', version: '1.0.0' }))
    await expect(installer.install({ type: 'local', path: bad })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_INSTALL_MANIFEST_INVALID'
    )

    // Upgrade of an unknown plugin fails without touching anything.
    await expect(installer.upgrade('missing-plugin', { type: 'local', path: allowed })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginInstallError && error.code === 'PLUGIN_NOT_FOUND'
    )
    // Upgrade source with a different manifest id is rejected before replacing the installed plugin.
    const goodSource = writePluginSource(allowed, { id: 'acme-one', version: '1.0.0', marker: 'one', dirName: 'one' })
    await installer.install({ type: 'local', path: goodSource })
    const otherSource = writePluginSource(allowed, { id: 'acme-two', version: '2.0.0', marker: 'two', dirName: 'two' })
    await expect(installer.upgrade('acme-one', { type: 'local', path: otherSource })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginInstallError && error.code === 'PLUGIN_INSTALL_CONFLICT'
    )
    const stillThere = new PluginHost({ pluginsDir, verifyLock: true })
    await stillThere.load()
    expect(stillThere.list()).toMatchObject([{ id: 'acme-one', version: '1.0.0', status: 'LOADED' }])
  })
})
