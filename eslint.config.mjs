import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

const layerImportRule = (patterns, message) => [
  'error',
  {
    patterns: patterns.map((group) => ({ group: [group], message }))
  }
]

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/dist-module/**',
      'extensions/**',
      'data/**',
      'out/**',
      'archive/**',
      'docs/**',
      'config/**',
      'plugins/plugins.lock.yaml',
      '**/*.d.ts'
    ]
  },
  js.configs.recommended,
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser }
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-empty': 'off',
      'no-control-regex': 'off'
    }
  },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: { jsx: true }
      },
      globals: { ...globals.node, ...globals.browser }
    },
    plugins: {
      '@typescript-eslint': tseslint.plugin,
      'react-hooks': {
        rules: {
          'exhaustive-deps': {
            meta: { schema: [] },
            create: () => ({})
          }
        }
      }
    },
    rules: {
      // Syntax-level checks only; typecheck covers types and unused symbols.
      'no-undef': 'off',
      'no-unused-vars': 'off',
      'no-empty': 'off',
      'no-control-regex': 'off',
      'no-useless-escape': 'off',
      'no-case-declarations': 'off',
      'no-empty-pattern': 'off',
      'no-cond-assign': 'off',
      'no-misleading-character-class': 'off',
      'no-prototype-builtins': 'off',
      'no-constant-condition': 'off',
      'no-async-promise-executor': 'off',
      'no-unsafe-finally': 'off',
      'no-unsafe-optional-chaining': 'off',
      'no-fallthrough': 'off',
      'prefer-const': 'off',
      'react-hooks/exhaustive-deps': 'off'
    }
  },
  {
    // Dependency direction: nm-core must not depend on runtime, console or app layers.
    files: ['packages/nm-core/src/**/*.ts'],
    rules: {
      'no-restricted-imports': layerImportRule(
        ['@nexmux/nm-runtime', '@nexmux/nm-runtime/*', '@nexmux/nm-console', '@nexmux/nm-console/*', '@comlino/console', '@comlino/console/*', '@comlino/admin', '@comlino/admin/*', '@comlino/service', '@comlino/service/*', '@comlino/web', '@comlino/web/*', '@comlino/extensions', '@comlino/extensions/*'],
        'nm-core may only depend on @comlino/base, @comlino/core and low-level libraries'
      )
    }
  },
  {
    // nm-runtime depends on nm-core only; never on nm-console or admin UI layers.
    files: ['packages/nm-runtime/src/**/*.ts'],
    rules: {
      'no-restricted-imports': layerImportRule(
        ['@nexmux/nm-console', '@nexmux/nm-console/*', '@comlino/admin', '@comlino/admin/*', '@comlino/console', '@comlino/console/*', '@comlino/web', '@comlino/web/*', '@comlino/ui-admin', '@comlino/ui-admin/*', '@comlino/ui-modules', '@comlino/ui-modules/*', '@comlino/ui-shared', '@comlino/ui-shared/*'],
        'nm-runtime may depend on nm-core and service ports, not on nm-console/admin UI'
      )
    }
  },
  {
    // nm-console depends on nm-core; never on nm-runtime (Runtime talks over internal ports).
    files: ['packages/nm-console/src/server/**/*.ts'],
    rules: {
      'no-restricted-imports': layerImportRule(
        ['@nexmux/nm-runtime', '@nexmux/nm-runtime/*'],
        'nm-console must not import nm-runtime; use internal service ports instead'
      )
    }
  },
  {
    // Browser client bundle must not import server code.
    files: ['packages/nm-console/src/client/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': layerImportRule(
        ['**/server/**', '../../server/*', '../../../server/*'],
        'client bundle must not import server modules'
      )
    }
  },
  {
    files: ['apps/console/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': layerImportRule(
        ['@nexmux/gateway-app', '../../gateway/*'],
        'apps are independent composition roots'
      )
    }
  },
  {
    files: ['apps/gateway/src/**/*.ts'],
    rules: {
      'no-restricted-imports': layerImportRule(
        ['@nexmux/console-app', '@nexmux/nm-console', '@nexmux/nm-console/*', '../../console/*'],
        'the gateway app only mounts nm-runtime and never imports management code'
      )
    }
  }
)
