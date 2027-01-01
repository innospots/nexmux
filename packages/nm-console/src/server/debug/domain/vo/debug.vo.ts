export interface ModelInvokeDebugRequest {
  modelCode?: string
  providerCode?: string
  systemPrompt?: string
  text?: string
  chatParams?: {
    temperature?: number
    topP?: number
    maxTokens?: number
    reasoningEffort?: string
  }
}

export interface ModelInvokeDebugResult {
  reply: string
  tokensIn: number
  tokensOut: number
  ttftMs: number
  latencyMs: number
  status: number
  requestId: string
}

export interface ClientInvokeDebugRequest {
  clientCode?: string
  routeCode?: string
  text?: string
  routeTag?: string
}

export interface ClientInvokeDebugResult extends ModelInvokeDebugResult {
  clientCode?: string
  requestJson: string
  requestCompact: string
  responseJson: string
  responseCompact: string
  target: string
  routeGroup: string
  quotaPreview: string
  rateLimitResult: string
  routeTag: string
}

export interface DebugStreamMeta {
  requestId: string
  status: number
  latencyMs: number
  ttftMs: number
  tokensIn?: number
  tokensOut?: number
  routeGroup?: string
  target?: string
  quotaPreview?: string
  rateLimitResult?: string
  requestJson?: string
  responseJson?: string
}
