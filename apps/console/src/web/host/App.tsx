import { useCallback, useEffect, useMemo, useState, type ComponentProps } from 'react'
import { SitemapApp } from '@pactor-app/app'
import { CatalogTree, Login, PermissionGrantPanel } from '@pactor-app/blocks'
import { registerChartComponents } from '@pactor-app/chart'
import { createComponentRegistry } from '@pactor-app/ui/components'
import { moduleExtensions } from 'virtual:comlino-modules'
import { mergeModuleExtensions } from '@comlino/ui-modules'
import { createComlinoHttpAdapter } from './http-adapter.js'
import { NexmuxAppearanceProvider } from './appearance.js'
import { NexmuxAppShell } from './navigation-shell.js'

/** Stable across renders: the runtime reuses it as a page-factory input. */
const httpAdapter = createComlinoHttpAdapter()

const componentRegistry = () => {
  const registry = createComponentRegistry()
  registerChartComponents(registry)
  return registry
}

type SitemapProps = ComponentProps<typeof SitemapApp>
type AppComponent = NonNullable<SitemapProps['components']>[string]
type AppAction = NonNullable<SitemapProps['actions']>[string]

const DEFAULT_LOCALE = 'zh-CN'
const LOCALE_STORAGE_KEY = 'pactor.locale'
const PASSWORD_CHANGE_PATH = '/change-password'

function requiresPasswordChange(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false
  const envelope = body as {
    success?: unknown
    data?: { passwordChangeRequired?: unknown; passwordExpired?: unknown } | null
  }
  return (
    envelope.success === true &&
    envelope.data != null &&
    (envelope.data.passwordChangeRequired === true || envelope.data.passwordExpired === true)
  )
}

const shellText: Record<string, { loading: string; notFound: string; error: string }> = {
  'zh-CN': { loading: '加载中…', notFound: '页面不存在', error: '加载失败' },
  'en-US': { loading: 'Loading…', notFound: 'Page not found', error: 'Failed to load' }
}

function readStoredLocale(): string {
  if (typeof window === 'undefined') return DEFAULT_LOCALE
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY)
    return stored === 'en-US' || stored === 'zh-CN' ? stored : DEFAULT_LOCALE
  } catch {
    return DEFAULT_LOCALE
  }
}

/**
 * Nexmux shell client entry.
 *
 * Module components/actions/messages are merged from enabled extensions at
 * build time (`virtual:comlino-modules`). Charts come from `@pactor-app/chart`.
 */
export function App() {
  const merged = useMemo(
    () => mergeModuleExtensions<AppComponent, AppAction>(moduleExtensions),
    []
  )
  const components = useMemo(
    () => ({
      ...merged.components,
      NexmuxAppShell,
      Login,
      CatalogTree,
      PermissionGrantPanel
    }),
    [merged.components]
  )
  const [locale, setLocale] = useState<string>(() => readStoredLocale())
  const navigate = useCallback((to: string): void => {
    const queryIndex = to.indexOf('?')
    const path = queryIndex >= 0 ? to.slice(0, queryIndex) : to
    const query = queryIndex >= 0 ? to.slice(queryIndex) : ''
    // Comlino's framework IAM pages navigate to their canonical `/iam*`
    // paths; Nexmux mounts the same pages under `/console/*`.
    const target =
      path === '/iam/detail'
        ? `/console/roles/detail${query}`
        : path === '/iam'
          ? `/console/roles${query}`
          : to
    window.history.pushState(null, '', target)
    window.dispatchEvent(new Event('pactor:sitemap-navigate'))
  }, [])

  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  // Restricted sessions (provisioned/reset/expired passwords) may only reach the
  // password-change page; redirect early on full page reloads.
  useEffect(() => {
    let cancelled = false
    void fetch('/api/auth/me', { credentials: 'same-origin' })
      .then((response) => (response.ok ? (response.json() as Promise<unknown>) : undefined))
      .then((body) => {
        if (cancelled || !requiresPasswordChange(body)) return
        if (window.location.pathname === PASSWORD_CHANGE_PATH || window.location.pathname === '/login') return
        window.location.replace(PASSWORD_CHANGE_PATH)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const onLocale = (event: Event) => {
      const next = (event as CustomEvent<unknown>).detail
      if (next === 'zh-CN' || next === 'en-US') setLocale(next)
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === LOCALE_STORAGE_KEY && (event.newValue === 'zh-CN' || event.newValue === 'en-US')) {
        setLocale(event.newValue)
      }
    }
    window.addEventListener('comlino:locale-change', onLocale)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('comlino:locale-change', onLocale)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  const text = shellText[locale] ?? shellText[DEFAULT_LOCALE]!

  return (
    <NexmuxAppearanceProvider>
      <SitemapApp
        sources={['/api/sitemap']}
        navigate={navigate}
        pageEndpoint={(pageId: string) => `/api/pages/${pageId}`}
        httpAdapter={httpAdapter}
        locale={locale}
        defaultLocale={DEFAULT_LOCALE}
        messages={merged.messages}
        componentRegistry={componentRegistry}
        loading={<div className="comlino-loading">{text.loading}</div>}
        renderNotFound={(path) => (
          <div className="comlino-not-found">
            {text.notFound}: {path}
          </div>
        )}
        renderError={(error) => (
          <div className="comlino-error">
            {text.error}: {error.message}
          </div>
        )}
        components={components}
        actions={merged.actions}
      />
    </NexmuxAppearanceProvider>
  )
}
