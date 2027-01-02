import { Icon, UserMenu } from '@pactor-app/ui'
import { withCsrfHeader } from '@comlino/ui-modules'
import {
  NavigationProvider,
  NavigationShell,
  normalizeNavigationConfig,
  type NavigationItem
} from '@pactor-app/ui/ui'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNexmuxAppearance } from './appearance.js'

interface SessionMenuItem {
  id?: string
  key?: string
  path?: string
  label?: string
  title?: string
  icon?: string
  disabled?: boolean
  hidden?: boolean
  type?: string
  children?: SessionMenuItem[]
}

export interface NexmuxAppShellProps {
  menus?: SessionMenuItem[]
  user?: { name?: string; email?: string }
  onNavigate?: (to: string) => void
  children?: ReactNode
}


function menuRoute(item: SessionMenuItem): string | undefined {
  if (typeof item.path === 'string') return item.path
  if (typeof item.key === 'string' && item.key.startsWith('/')) return item.key
  return undefined
}

/** Normalize Comlino/Pactor session menus into the latest Navigation resource model. */
function toNavigationItems(menus: SessionMenuItem[] | undefined, flattenGroups: boolean): NavigationItem[] {
  const items: NavigationItem[] = []
  for (const menu of menus ?? []) {
    const route = menuRoute(menu)
    const children = toNavigationItems(menu.children, flattenGroups)
    const id = menu.id ?? menu.key ?? route ?? menu.label ?? menu.title
    if (!id) continue
    if (menu.hidden && children.length === 0) continue
    const hasChildren = children.length > 0
    const isGroup = !flattenGroups && (menu.type === 'group' || (hasChildren && route === undefined))
    const item: NavigationItem = {
      id,
      type: isGroup ? 'group' : hasChildren ? 'module' : 'item',
      label: menu.title ?? menu.label ?? id,
      ...(menu.icon !== undefined ? { icon: menu.icon } : {}),
      ...(menu.disabled !== undefined ? { disabled: menu.disabled } : {}),
      ...(hasChildren
        ? { children, ...(route !== undefined ? { defaultRoute: route } : {}) }
        : route !== undefined
          ? { route }
          : {})
    }
    items.push(item)
  }
  return items
}

function useActivePath(): string {
  const read = () => (typeof window === 'undefined' ? '/' : window.location.pathname)
  const [pathname, setPathname] = useState(read)
  useEffect(() => {
    const sync = () => setPathname(read())
    window.addEventListener('popstate', sync)
    window.addEventListener('pactor:sitemap-navigate', sync)
    return () => {
      window.removeEventListener('popstate', sync)
      window.removeEventListener('pactor:sitemap-navigate', sync)
    }
  }, [])
  return pathname
}

/**
 * Nexmux admin shell using Pactor's latest Navigation elements
 * (`NavigationProvider` + `NavigationShell`) with appearance-driven navigation
 * settings and container background.
 */
export function NexmuxAppShell({ menus, user, onNavigate, children }: NexmuxAppShellProps) {
  const { navigation } = useNexmuxAppearance()
  const pathname = useActivePath()

  const items = useMemo(() => {
    const normalized = normalizeNavigationConfig(navigation)
    const layout = normalized.layout
    const presentation = layout === 'expanded' ? normalized.expanded.presentation.type : 'tree'
    const flattenGroups = layout !== 'expanded' || presentation !== 'group'
    return toNavigationItems(menus, flattenGroups)
  }, [menus, navigation])

  const navigateTo = (to: string) => {
    if (!to || to === pathname) return
    onNavigate?.(to)
  }

  const brand = (
    <div className="nexmux-shell-brand">
      <span className="nexmux-shell-brand-mark" aria-hidden="true">
        N
      </span>
      <span className="nexmux-shell-brand-title">Nexmux</span>
    </div>
  )

  const footer = (
    <div className="nexmux-shell-footer">
      <UserMenu
        variant="sidebar"
        align="start"
        side="top"
        showName
        showTheme
        showLanguage
        user={{
          name: user?.name ?? '管理员',
          email: user?.email ?? 'admin@nexmux.local'
        }}
        items={[{ label: '个人资料', value: 'profile', icon: 'user' }]}
        onSelect={(value) => {
          if (value === 'profile') navigateTo('/console/profile')
        }}
        onLanguageChange={(language) => {
          window.dispatchEvent(new CustomEvent('comlino:locale-change', { detail: language }))
        }}
        onSignOut={() => {
          const request: { method: string; credentials: RequestCredentials; headers: Record<string, string> } = {
            method: 'POST',
            credentials: 'include',
            headers: { accept: 'application/json' }
          }
          void fetch('/api/auth/logout', withCsrfHeader(request))
            .catch(() => undefined)
            .finally(() => {
              window.location.assign('/login')
            })
        }}
        className="nexmux-shell-usermenu"
      />
    </div>
  )

  return (
    <NavigationProvider
      items={items}
      navigation={navigation}
      activePath={pathname}
      size="md"
      labels={{
        label: '主导航',
        expand: '展开导航',
        collapse: '收起导航',
        openMenu: '打开导航',
        closeMenu: '关闭导航',
        closeOverlay: '关闭导航浮层',
        toggle: '切换导航显示',
        back: '返回'
      }}
      renderIcon={(name) => <Icon name={name} className="size-4" />}
      onNavigate={({ route }) => navigateTo(route)}
    >
      <NavigationShell className="nexmux-shell" contentClassName="nexmux-shell-content" header={brand} footer={footer}>
        {children}
      </NavigationShell>
    </NavigationProvider>
  )
}
