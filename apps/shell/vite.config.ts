import react from '@vitejs/plugin-react'
import { comlinoModules } from '@comlino/ui-modules/vite'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

/** Nexmux shell frontend build: module client bundles come from enabled extensions. */
export default defineConfig({
  root: import.meta.dirname,
  plugins: [
    react(),
    comlinoModules({
      root: import.meta.dirname,
      workspaceRoot: fileURLToPath(new URL('../..', import.meta.url)),
      extensionsFile: fileURLToPath(new URL('../../config/extensions.admin.yaml', import.meta.url)),
      target: 'admin',
      verbose: true
    })
  ],
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
    sourcemap: true
  },
  resolve: {
    dedupe: [
      'react',
      'react-dom',
      'pactor-app',
      '@pactor-app/app',
      '@pactor-app/appearance',
      '@pactor-app/blocks',
      '@pactor-app/chart',
      '@pactor-app/core',
      '@pactor-app/expression',
      '@pactor-app/permission',
      '@pactor-app/resource',
      '@pactor-app/router',
      '@pactor-app/runtime',
      '@pactor-app/schema',
      '@pactor-app/theme',
      '@pactor-app/ui'
    ]
  },
  server: {
    port: 8082,
    strictPort: true
  }
})
