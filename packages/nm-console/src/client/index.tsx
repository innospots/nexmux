import React from 'react'
import { CardLink, StatusToggleIcon, TextLink } from './shared/components/card-links.js'
import { ChipFilter } from './shared/components/chip-filter.js'
import { ChipNode } from './shared/components/chip-node.js'
import { DebugChat } from './shared/components/debug-chat.js'
import { LogStatus } from './shared/components/log-status.js'
import { StatusBadge } from './shared/components/status-badge.js'
import { CollapsibleSection } from './shared/components/collapsible-section.js'
import { ApiKeyManager } from './shared/components/api-key-manager.js'
import { ProviderModelCatalog } from './shared/components/provider-model-catalog.js'
import { TimeMultiplierEditor } from './shared/components/time-multiplier-editor.js'
import { ProviderIconPicker } from './shared/components/provider-icon-picker.js'
import { ProviderQuickCreate } from './shared/components/provider-quick-create.js'
import { AppearanceStudioPanel } from './shared/components/appearance-studio.js'
import { pactorActions } from './shared/actions.js'
import { sharedMessages } from './shared/shared.messages.js'
import './shared/styles.css'

/** Pactor module client extensions: components, actions and messages. */
export const extensions = {
  components: {
    ChipNode,
    ChipFilter,
    StatusBadge,
    CollapsibleSection,
    ApiKeyManager,
    ProviderModelCatalog,
    TimeMultiplierEditor,
    ProviderIconPicker,
    ProviderQuickCreate,
    LogStatus,
    DebugChat,
    ProviderCardLink: CardLink,
    ModelCardLink: CardLink,
    RouteCardLink: CardLink,
    TemplateCardLink: CardLink,
    TextLink,
    StatusToggleIcon,
    AppearanceStudio: AppearanceStudioPanel
  },
  actions: pactorActions,
  messages: sharedMessages
}

// Keep React referenced for classic JSX builds.
void React
