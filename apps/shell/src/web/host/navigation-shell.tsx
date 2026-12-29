import { Icon } from '@pactor-app/ui'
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

const APPEARANCE_PATH = '/console/appearance-settings'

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
      <button
        type="button"
        className="nexmux-shell-footer-link"
        data-active={pathname === APPEARANCE_PATH}
        onClick={() => navigateTo(APPEARANCE_PATH)}
      >
        <Icon name="palette" className="size-4" />
        <span>外观与导航</span>
      </button>
      <div className="nexmux-shell-user">
        <span className="nexmux-shell-user-avatar" aria-hidden="true">
          <Icon name="user-round" className="size-4" />
        </span>
        <div className="nexmux-shell-user-meta">
          <span className="nexmux-shell-user-name">{user?.name ?? '管理员'}</span>
          <span className="nexmux-shell-user-email">{user?.email ?? 'admin@nexmux.local'}</span>
        </div>
      </div>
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
