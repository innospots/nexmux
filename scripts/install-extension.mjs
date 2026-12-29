#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadApplicationConfig } from '@comlino/core/config'
import { ArtifactStore, ExtensionInstaller, OperationLog } from '@comlino/extensions'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const consoleDir = 'packages/nm-console'
const appRoot = join(root, 'apps/shell')
const distDir = join(root, consoleDir, 'dist')

function run(args) {
  execFileSync('pnpm', ['exec', ...args], { cwd: root, stdio: 'inherit' })
}

run(['comlino', 'extension', 'validate', consoleDir])
run(['comlino', 'extension', 'explain', consoleDir])
run(['comlino', 'extension', 'pack', consoleDir, '--format', 'tgz'])

if (!existsSync(distDir)) throw new Error(`Extension dist directory missing: ${distDir}`)
const archive = readdirSync(distDir)
  .filter((name) => name.endsWith('.tgz'))
  .sort()
  .at(-1)
if (!archive) throw new Error('No packed extension archive found')

// The shell lives at apps/shell (not apps/admin), so the CLI's realm-based
// application discovery cannot find config/application.*.yaml. Drive the same
// @comlino/extensions lifecycle with the shell's explicit extension paths.
const profile = process.env.COMLINO_PROFILE === 'prod' ? 'prod' : 'dev'
const config = await loadApplicationConfig({ root: appRoot, profile })
const installedVersion = (name) => {
  const file = join(appRoot, 'node_modules', name, 'package.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).version : undefined
}
const storeRoot = config.extensionsRoot ?? join(root, 'extensions')
const desiredPath = config.extensionsFile ?? join(root, 'config', 'extensions.admin.yaml')
const lockPath = config.lockFile ?? join(root, 'config', 'extensions.admin.lock.yaml')
const installer = new ExtensionInstaller({
  store: new ArtifactStore(storeRoot, { allowUnsigned: profile !== 'prod' }),
  desiredPath,
  lockPath,
  root,
  framework: {
    comlino: '0.5.1',
    ...(installedVersion('cordis') !== undefined ? { cordis: installedVersion('cordis') } : {}),
    ...(installedVersion('@pactor-app/app') !== undefined
      ? { pactor: installedVersion('@pactor-app/app') }
      : {}),
    database: config.database?.driver ?? 'sqlite',
    target: 'admin'
  },
  operations: new OperationLog()
})

const installed = await installer.installArchive(join(distDir, archive))
console.log(
  `Installed ${installed.artifact.id}@${installed.artifact.version} (${installed.artifact.digest})`
)
// Make sure the desired state points at the installed version/target.
await installer.enable({
  id: installed.artifact.id,
  version: installed.artifact.version,
  targets: { admin: true }
})
const plan = await installer.plan()
console.log(`Plan ${plan.planId} revision=${plan.revision} actions=${plan.actions.length}`)
const applied = await installer.apply(plan)
console.log(`Applied plan: revision ${applied.revision}, ${applied.actions} actions`)
const planFile = join(root, '.plan.json')
if (existsSync(planFile)) rmSync(planFile)
