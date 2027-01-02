import {
  APPEARANCE_SETTINGS_EVENT,
  DEFAULT_APPEARANCE_SETTINGS,
  applyAppearanceSettings,
  normalizeAppearanceSettings,
  readAppearancePreview,
  subscribeAppearancePreview,
  withNavigationDensity,
  type AppearanceSettings
} from '@pactor-app/appearance'
import type { NavigationConfig } from '@pactor-app/ui/ui'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

const APPEARANCE_ENDPOINT = '/api/d/appearance-settings'

interface NexmuxAppearanceContextValue {
  settings: AppearanceSettings
  /** Appearance density merged into the navigation config. */
  navigation: NavigationConfig
}

const NexmuxAppearanceContext = createContext<NexmuxAppearanceContextValue>({
  settings: DEFAULT_APPEARANCE_SETTINGS,
  navigation: withNavigationDensity(DEFAULT_APPEARANCE_SETTINGS).navigation
})

function unwrapEnvelope(value: unknown): unknown {
  if (value && typeof value === 'object' && 'success' in value && 'data' in value) {
    const envelope = value as { success?: unknown; data?: unknown }
    if (envelope.success === true) return envelope.data
  }
  return value
}

/**
 * Shell appearance provider backed by the persisted appearance settings endpoint.
 *
 * - loads saved settings and applies them to `document` via Pactor Appearance;
 * - listens for live preview events from AppearanceStudio;
 * - reloads saved settings on save/leave events.
 */
export function NexmuxAppearanceProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppearanceSettings>(() => DEFAULT_APPEARANCE_SETTINGS)
  const [preview, setPreview] = useState<AppearanceSettings | null>(() => readAppearancePreview())
  const reloadRef = useRef<() => void>(() => {})

  useEffect(() => {
    let alive = true

    async function load() {
      try {
        const response = await fetch(APPEARANCE_ENDPOINT, { cache: 'no-store' })
        if (!response.ok) return
        const raw = unwrapEnvelope(await response.json())
        if (!alive) return
        setSettings(normalizeAppearanceSettings(raw, { warn: false }).value)
      } catch {
        // Endpoint unavailable: keep defaults.
      }
    }

    reloadRef.current = () => void load()
    void load()
    const onChange = () => void load()
    window.addEventListener(APPEARANCE_SETTINGS_EVENT, onChange)
    return () => {
      alive = false
      window.removeEventListener(APPEARANCE_SETTINGS_EVENT, onChange)
    }
  }, [])

  useEffect(
    () =>
      subscribeAppearancePreview(() => {
        const next = readAppearancePreview()
        setPreview(next)
        if (next === null) reloadRef.current()
      }),
    []
  )

  const effective = preview ?? settings

  useEffect(() => {
    applyAppearanceSettings(effective)
  }, [effective])

  const value = useMemo<NexmuxAppearanceContextValue>(
    () => ({
      settings: effective,
      navigation: withNavigationDensity(effective).navigation
    }),
    [effective]
  )

  return <NexmuxAppearanceContext.Provider value={value}>{children}</NexmuxAppearanceContext.Provider>
}

export function useNexmuxAppearance(): NexmuxAppearanceContextValue {
  return useContext(NexmuxAppearanceContext)
}
