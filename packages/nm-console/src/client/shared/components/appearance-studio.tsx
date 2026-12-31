import React from 'react'
import { AppearanceStudio as PactorAppearanceStudio } from '@pactor-app/appearance/react'
import type { AppearanceSettings } from '@pactor-app/appearance'
import type { AppearanceSettingsInput } from '@pactor-app/appearance/react'

export interface AppearanceStudioPanelProps {
  /** Data source document (`${data.appearance}`). */
  initialValues?: AppearanceSettingsInput
  onValuesChange?: (next: AppearanceSettings) => void
  onChange?: (next: AppearanceSettings) => void
  onSubmit?: (next: AppearanceSettings) => void
}

/**
 * DSL adapter for Pactor's latest appearance & navigation settings studio.
 * Uses the `value` prop so a late dataSource load is adopted into the panel.
 */
export function AppearanceStudioPanel({
  initialValues,
  onValuesChange,
  onChange,
  onSubmit
}: AppearanceStudioPanelProps) {
  return (
    <PactorAppearanceStudio
      className="nexmux-appearance-studio"
      value={initialValues}
      onValuesChange={onValuesChange}
      onChange={onChange}
      onSubmit={onSubmit}
    />
  )
}
