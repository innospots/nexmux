import React from 'react'
import { CardLink, StatusToggleIcon, TextLink } from './shared/components/card-links.js'
import { ChipFilter } from './shared/components/chip-filter.js'
import { ChipNode } from './shared/components/chip-node.js'
import { DebugChat } from './shared/components/debug-chat.js'
import { LogStatus } from './shared/components/log-status.js'
import { StatusBadge } from './shared/components/status-badge.js'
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
