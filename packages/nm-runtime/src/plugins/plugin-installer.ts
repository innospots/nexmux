import { spawn } from 'node:child_process'
import { access, cp, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { computePluginDigest } from './digest.js'
import { PluginHostError } from './plugin-host.js'

export type PluginInstallSourceType = 'local' | 'npm' | 'git'

export interface PluginInstallSource {
  type?: PluginInstallSourceType | string
  path?: string
  package?: string
  version?: string
  url?: string
  ref?: string
  subdir?: string
}

export interface PluginInstallResult {
  pluginId: string
  name: string
  version: string
  digest: string
  action: 'installed' | 'upgraded' | 'unchanged'
  previousVersion?: string
  artifactPath: string
  restartRequired: boolean
}

export interface PluginUninstallResult {
  pluginId: string
  digest: string | null
  removed: boolean
  restartRequired: boolean
}

export interface PluginInstallerOptions {
  pluginsDir: string
  lockFile?: string
  /** Local install source whitelist roots (defaults to env NEXMUX_PLUGIN_INSTALL_ROOTS or [pluginsDir]). */
  installRoots?: string[]
  env?: NodeJS.ProcessEnv
  fetcher?: typeof fetch
  runCommand?: (command: string, args: string[], options?: { cwd?: string }) => Promise<{ stdout: string; stderr: string }>
}

interface DiscoveredPlugin {
  dir: string
  manifest: { id: string; name: string; version: string; kind?: string; entry?: string }
}

interface PluginLockEntry {
  id: string
  version: string
  kind: string
  digest: string
}

const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/
const NPM_PACKAGE_PATTERN = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/
const NPM_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const GIT_REF_PATTERN = /^(?:[0-9a-f]{7,40}|v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/
const GIT_URL_PATTERN = /^(?:https:\/\/|ssh:\/\/|git@[^:]+:)[^\s]+$/

export class PluginInstallError extends PluginHostError {
  constructor(code: string, message: string) {
    super(code, message)
    this.name = 'PluginInstallError'
  }
}

function defaultRunCommand(
  command: string,
  args: string[],
  options: { cwd?: string } = {}
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < 200_000) stdout += chunk.toString()
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 200_000) stderr += chunk.toString()
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolvePromise({ stdout, stderr })
      else reject(new Error(`${command} exited with code ${code}: ${stderr.trim().slice(0, 300)}`))
    })
  })
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false
  )
}

async function discoverPluginDirs(root: string, depth = 0, maxDepth = 3): Promise<string[]> {
  const result: string[] = []
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const directories = entries
    .filter((entry) => entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.'))
    .sort((left, right) => left.name.localeCompare(right.name))
  for (const entry of directories) {
    const full = join(root, entry.name)
    if (await exists(join(full, 'manifest.yaml'))) {
      result.push(full)
      continue
    }
    if (depth < maxDepth) result.push(...(await discoverPluginDirs(full, depth + 1, maxDepth)))
  }
  return result
}

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function copyFilter(source: string): boolean {
  const base = source.split(/[\\/]/).pop() ?? ''
  return base !== 'node_modules' && base !== '.git'
}

/** Install/upgrade/uninstall plugins with local whitelist, pinned NPM/Git sources, content-addressed artifacts and lock maintenance. */
export class PluginInstaller {
  private readonly pluginsDir: string
  private readonly lockFile: string
  private readonly env: NodeJS.ProcessEnv
  private readonly explicitRoots?: string[]
  private readonly runCommand: (command: string, args: string[], options?: { cwd?: string }) => Promise<{ stdout: string; stderr: string }>

  constructor(options: PluginInstallerOptions) {
    if (typeof options.pluginsDir !== 'string' || options.pluginsDir.trim() === '') {
      throw new PluginInstallError('PLUGIN_INSTALL_CONFIG', 'pluginsDir is required to manage plugin installation')
    }
    this.pluginsDir = resolve(options.pluginsDir)
    this.lockFile = options.lockFile ?? join(this.pluginsDir, 'plugins.lock.yaml')
    this.env = options.env ?? process.env
    this.explicitRoots = options.installRoots
    this.runCommand = options.runCommand ?? defaultRunCommand
  }

  private async installRoots(): Promise<string[]> {
    const configured =
      this.explicitRoots ??
      (this.env.NEXMUX_PLUGIN_INSTALL_ROOTS !== undefined && this.env.NEXMUX_PLUGIN_INSTALL_ROOTS.trim() !== ''
        ? this.env.NEXMUX_PLUGIN_INSTALL_ROOTS.split(/[:,]/).map((item) => item.trim()).filter(Boolean)
        : [this.pluginsDir])
    const roots: string[] = []
    for (const root of configured) {
      const resolved = await realpath(resolve(root)).catch(() => null)
      if (resolved !== null) roots.push(resolved)
    }
    return roots
  }

  private async resolveLocalSource(source: PluginInstallSource): Promise<string> {
    const raw = typeof source.path === 'string' ? source.path.trim() : ''
    if (raw === '') throw new PluginInstallError('PLUGIN_INSTALL_SOURCE_INVALID', 'local source requires path')
    const candidate = isAbsolute(raw) ? raw : resolve(process.cwd(), raw)
    const real = await realpath(candidate).catch(() => null)
    if (real === null) throw new PluginInstallError('PLUGIN_INSTALL_SOURCE_INVALID', `local plugin path not found: ${raw}`)
    const info = await stat(real)
    if (!info.isDirectory()) throw new PluginInstallError('PLUGIN_INSTALL_SOURCE_INVALID', 'local plugin source must be a directory')
    const roots = await this.installRoots()
    if (!roots.some((root) => isInside(root, real))) {
      throw new PluginInstallError('PLUGIN_INSTALL_PATH_DENIED', 'local plugin path is outside the configured install roots')
    }
    return real
  }

  private async stageSource(source: PluginInstallSource, stagingRoot: string): Promise<string> {
    const type = (source.type ?? '').toString().toLowerCase()
    const staged = join(stagingRoot, 'plugin')
    if (type === 'local') {
      const sourceDir = await this.resolveLocalSource(source)
      await cp(sourceDir, staged, { recursive: true, filter: copyFilter })
      return staged
    }
    if (type === 'npm') {
      const packageName = typeof source.package === 'string' ? source.package.trim() : ''
      const version = typeof source.version === 'string' ? source.version.trim() : ''
      if (!NPM_PACKAGE_PATTERN.test(packageName)) {
        throw new PluginInstallError('PLUGIN_INSTALL_SOURCE_INVALID', 'npm source requires a valid package name')
      }
      if (!NPM_VERSION_PATTERN.test(version)) {
        throw new PluginInstallError('PLUGIN_INSTALL_SOURCE_INVALID', 'npm source requires an exact pinned version (x.y.z)')
      }
      const packDir = join(stagingRoot, 'npm-pack')
      await mkdir(packDir, { recursive: true })
      const spec = packageName.startsWith('@')
        ? `${packageName.split('/')[0]}/${packageName.split('/')[1]}@${version}`
        : `${packageName}@${version}`
      await this.runCommand('npm', ['pack', spec, '--pack-destination', packDir], { cwd: packDir })
      const tgz = (await readdir(packDir)).find((file) => file.endsWith('.tgz'))
      if (tgz === undefined) throw new PluginInstallError('PLUGIN_INSTALL_SOURCE_INVALID', 'npm pack produced no tarball')
      const extractDir = join(stagingRoot, 'npm-extract')
      await mkdir(extractDir, { recursive: true })
      await this.runCommand('tar', ['-xzf', join(packDir, tgz), '-C', extractDir], { cwd: extractDir })
      const packageDir = await exists(join(extractDir, 'package')) ? join(extractDir, 'package') : extractDir
      const subdir = typeof source.subdir === 'string' && source.subdir !== '' ? resolve(packageDir, source.subdir) : packageDir
      if (!isInside(packageDir, subdir)) throw new PluginInstallError('PLUGIN_INSTALL_SOURCE_INVALID', 'npm subdir escapes package root')
      await cp(subdir, staged, { recursive: true, filter: copyFilter })
      return staged
    }
    if (type === 'git') {
      const url = typeof source.url === 'string' ? source.url.trim() : ''
      const ref = typeof source.ref === 'string' ? source.ref.trim() : ''
      if (!GIT_URL_PATTERN.test(url)) {
        throw new PluginInstallError('PLUGIN_INSTALL_SOURCE_INVALID', 'git source requires an https/ssh/git@ repository URL')
      }
      if (!GIT_REF_PATTERN.test(ref)) {
        throw new PluginInstallError('PLUGIN_INSTALL_SOURCE_INVALID', 'git source requires a pinned commit sha or version tag')
      }
      const repoDir = join(stagingRoot, 'git-repo')
      await this.runCommand('git', ['clone', '--depth', '1', '--branch', ref, url, repoDir], { cwd: stagingRoot })
      const subdir = typeof source.subdir === 'string' && source.subdir !== '' ? resolve(repoDir, source.subdir) : repoDir
      if (!isInside(repoDir, subdir)) throw new PluginInstallError('PLUGIN_INSTALL_SOURCE_INVALID', 'git subdir escapes repository root')
      await cp(subdir, staged, { recursive: true, filter: copyFilter })
      return staged
    }
    throw new PluginInstallError('PLUGIN_INSTALL_SOURCE_INVALID', 'source.type must be local, npm or git')
  }

  private async readManifest(dir: string): Promise<DiscoveredPlugin['manifest']> {
    const manifestPath = join(dir, 'manifest.yaml')
    let parsed: unknown
    try {
      parsed = parseYaml(await readFile(manifestPath, 'utf8'))
    } catch {
      throw new PluginInstallError('PLUGIN_INSTALL_MANIFEST_INVALID', 'plugin manifest.yaml is missing or invalid')
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new PluginInstallError('PLUGIN_INSTALL_MANIFEST_INVALID', 'plugin manifest.yaml must be an object')
    }
    const record = parsed as Record<string, unknown>
    const id = typeof record.id === 'string' ? record.id.trim() : ''
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    const version = typeof record.version === 'string' ? record.version.trim() : ''
    if (!PLUGIN_ID_PATTERN.test(id)) {
      throw new PluginInstallError('PLUGIN_INSTALL_MANIFEST_INVALID', 'manifest.id must match [a-z0-9][a-z0-9._-]*')
    }
    if (name === '' || version === '') {
      throw new PluginInstallError('PLUGIN_INSTALL_MANIFEST_INVALID', 'manifest.name and manifest.version are required')
    }
    const entry = typeof record.entry === 'string' ? record.entry.trim() : undefined
    if (entry !== undefined) {
      const entryPath = resolve(dir, entry)
      if (!isInside(dir, entryPath) || !(await exists(entryPath))) {
        throw new PluginInstallError('PLUGIN_INSTALL_MANIFEST_INVALID', 'manifest.entry must point to an existing file inside the plugin')
      }
    }
    return {
      id,
      name,
      version,
      ...(typeof record.kind === 'string' ? { kind: record.kind } : {}),
      ...(entry !== undefined ? { entry } : {})
    }
  }

  private async discovered(): Promise<DiscoveredPlugin[]> {
    const result: DiscoveredPlugin[] = []
    for (const dir of await discoverPluginDirs(this.pluginsDir)) {
      const manifest = await this.readManifest(dir)
      result.push({ dir, manifest })
    }
    return result
  }

  private async writeLock(): Promise<PluginLockEntry[]> {
    const plugins: PluginLockEntry[] = []
    for (const plugin of await this.discovered()) {
      plugins.push({
        id: plugin.manifest.id,
        version: plugin.manifest.version,
        kind: plugin.manifest.kind ?? 'general',
        digest: await computePluginDigest(plugin.dir)
      })
    }
    plugins.sort((left, right) => left.id.localeCompare(right.id))
    const lock = {
      schemaVersion: '1.0',
      generatedBy: 'nexmux.plugin-installer',
      plugins
    }
    await mkdir(dirname(this.lockFile), { recursive: true })
    const temp = `${this.lockFile}.tmp-${process.pid}-${Date.now()}`
    await writeFile(temp, stringifyYaml(lock), 'utf8')
    await rename(temp, this.lockFile)
    return plugins
  }

  private async cleanupArtifacts(activeDigests: Set<string>): Promise<void> {
    const artifactsRoot = join(this.pluginsDir, '.artifacts')
    const entries = await readdir(artifactsRoot, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const digest = `sha256:${entry.name}`
      if (!activeDigests.has(digest)) await rm(join(artifactsRoot, entry.name), { recursive: true, force: true })
    }
  }

  async install(source: PluginInstallSource): Promise<PluginInstallResult> {
    return this.installWithMode(source, 'install')
  }

  async upgrade(pluginId: string, source: PluginInstallSource): Promise<PluginInstallResult> {
    if (!PLUGIN_ID_PATTERN.test(pluginId)) {
      throw new PluginInstallError('PLUGIN_NOT_FOUND', `Invalid plugin id: ${pluginId}`)
    }
    const existing = (await this.discovered()).find((plugin) => plugin.manifest.id === pluginId)
    if (existing === undefined) {
      throw new PluginInstallError('PLUGIN_NOT_FOUND', `Plugin not installed: ${pluginId}`)
    }
    return this.installWithMode(source, 'upgrade', pluginId)
  }

  private async installWithMode(
    source: PluginInstallSource,
    mode: 'install' | 'upgrade',
    expectedId?: string
  ): Promise<PluginInstallResult> {
    if (source === null || typeof source !== 'object') {
      throw new PluginInstallError('PLUGIN_INSTALL_SOURCE_INVALID', 'install source must be an object')
    }
    const stagingRoot = await mkdtemp(join(tmpdir(), 'nexmux-plugin-stage-'))
    try {
      const staged = await this.stageSource(source, stagingRoot)
      const manifest = await this.readManifest(staged)
      if (expectedId !== undefined && manifest.id !== expectedId) {
        throw new PluginInstallError(
          'PLUGIN_INSTALL_CONFLICT',
          `upgrade source manifest id ${manifest.id} does not match requested plugin ${expectedId}`
        )
      }
      const digest = await computePluginDigest(staged)
      const existingPlugins = await this.discovered()
      const existing = existingPlugins.find((plugin) => plugin.manifest.id === manifest.id)
      if (mode === 'upgrade' && existing === undefined) {
        throw new PluginInstallError('PLUGIN_NOT_FOUND', `Plugin not installed: ${manifest.id}`)
      }
      if (existing === undefined) {
        const directTarget = join(this.pluginsDir, manifest.id)
        if (await exists(directTarget)) {
          throw new PluginInstallError('PLUGIN_INSTALL_CONFLICT', `plugins directory already contains ${manifest.id} without a matching manifest`)
        }
      }
      const previousDigest = existing !== undefined ? await computePluginDigest(existing.dir) : undefined
      if (existing !== undefined && previousDigest === digest && existing.manifest.version === manifest.version) {
        return {
          pluginId: manifest.id,
          name: manifest.name,
          version: manifest.version,
          digest,
          action: 'unchanged',
          previousVersion: existing.manifest.version,
          artifactPath: join(this.pluginsDir, '.artifacts', digest.replace(/^sha256:/, '')),
          restartRequired: false
        }
      }
      const artifactsRoot = join(this.pluginsDir, '.artifacts')
      const artifactPath = join(artifactsRoot, digest.replace(/^sha256:/, ''))
      if (!(await exists(artifactPath))) {
        await mkdir(artifactsRoot, { recursive: true })
        await cp(staged, artifactPath, { recursive: true, filter: copyFilter })
      }
      const targetDir = existing?.dir ?? join(this.pluginsDir, manifest.id)
      if (existing !== undefined) await rm(targetDir, { recursive: true, force: true })
      await mkdir(dirname(targetDir), { recursive: true })
      await cp(artifactPath, targetDir, { recursive: true, filter: copyFilter })
      const lockEntries = await this.writeLock()
      const activeDigests = new Set(lockEntries.map((entry) => entry.digest))
      await this.cleanupArtifacts(activeDigests)
      return {
        pluginId: manifest.id,
        name: manifest.name,
        version: manifest.version,
        digest,
        action: existing !== undefined ? 'upgraded' : 'installed',
        ...(existing !== undefined ? { previousVersion: existing.manifest.version } : {}),
        artifactPath,
        restartRequired: true
      }
    } finally {
      await rm(stagingRoot, { recursive: true, force: true })
    }
  }

  async uninstall(pluginId: string): Promise<PluginUninstallResult> {
    if (!PLUGIN_ID_PATTERN.test(pluginId)) {
      throw new PluginInstallError('PLUGIN_NOT_FOUND', `Invalid plugin id: ${pluginId}`)
    }
    const existing = (await this.discovered()).find((plugin) => plugin.manifest.id === pluginId)
    if (existing === undefined) {
      throw new PluginInstallError('PLUGIN_NOT_FOUND', `Plugin not installed: ${pluginId}`)
    }
    const digest = await computePluginDigest(existing.dir)
    await rm(existing.dir, { recursive: true, force: true })
    const lockEntries = await this.writeLock()
    await this.cleanupArtifacts(new Set(lockEntries.map((entry) => entry.digest)))
    return { pluginId, digest, removed: true, restartRequired: true }
  }
}

export function normalizePluginInstallSource(raw: unknown): PluginInstallSource {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const record = raw as Record<string, unknown>
  const nested = record.source !== null && typeof record.source === 'object' && !Array.isArray(record.source)
    ? (record.source as Record<string, unknown>)
    : record
  const source: PluginInstallSource = {}
  if (typeof nested.type === 'string') source.type = nested.type
  if (typeof nested.path === 'string') source.path = nested.path
  if (typeof nested.package === 'string') source.package = nested.package
  if (typeof nested.version === 'string') source.version = nested.version
  if (typeof nested.url === 'string') source.url = nested.url
  if (typeof nested.ref === 'string') source.ref = nested.ref
  if (typeof nested.subdir === 'string') source.subdir = nested.subdir
  return source
}
