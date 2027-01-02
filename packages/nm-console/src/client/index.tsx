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
import { RouteGroupEditor } from './shared/components/route-group-editor.js'
import { RouteGroupDetailView } from './shared/components/route-group-detail-view.js'
import { RouteListActions } from './shared/components/route-list-actions.js'
import { RouteLiveMonitor } from './shared/components/route-live-monitor.js'
import { GatewayAppKeys } from './shared/components/gateway-app-keys.js'
import { GatewayAccess } from './shared/components/gateway-access.js'
import { GatewayChat } from './shared/components/gateway-chat.js'
import { GatewayTemplateMenu } from './shared/components/gateway-template-menu.js'
import { ProviderChat } from './shared/components/provider-chat.js'
import { AppearanceStudioPanel } from './shared/components/appearance-studio.js'
import { PluginCenter, PluginDiagnostics } from './shared/components/plugin-center.js'
import { ModelPricingEditor, ModelPricingPanel } from './shared/components/model-pricing.js'
import { ModelSuppliersPanel } from './shared/components/model-suppliers.js'
import { PriceBookManager } from './shared/components/price-book-manager.js'
import { AlertCenter, CostReconciliationCenter } from './shared/components/monitor-center.js'
import { GatewayBillingPolicy } from './shared/components/gateway-billing-policy.js'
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
    RouteGroupEditor,
    RouteGroupDetailView,
    RouteListActions,
    RouteLiveMonitor,
    GatewayAppKeys,
    GatewayAccess,
    GatewayChat,
    GatewayTemplateMenu,
    ProviderChat,
    LogStatus,
    DebugChat,
    ProviderCardLink: CardLink,
    ModelCardLink: CardLink,
    RouteCardLink: CardLink,
    GatewayCardLink: CardLink,
    TemplateCardLink: CardLink,
    TextLink,
    StatusToggleIcon,
    AppearanceStudio: AppearanceStudioPanel,
    PluginCenter,
    PluginDiagnostics,
    ModelPricingEditor,
    ModelPricingPanel,
    ModelSuppliersPanel,
    PriceBookManager,
    AlertCenter,
    CostReconciliationCenter,
    GatewayBillingPolicy
  },
  actions: pactorActions,
  messages: sharedMessages
}

// Keep React referenced for classic JSX builds.
void React
