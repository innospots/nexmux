const TEMPLATES = [
  {
    code: 'openai',
    name: 'OpenAI',
    icon: 'zap',
    category: 'vendor',
    description: 'OpenAI official API (Responses & Chat Completions compatible).',
    baseUrl: 'https://api.openai.com/v1',
    protocol: 'openai-responses',
    providerType: 'COMMERCIAL',
    capabilities: ['text', 'image', 'tools', 'reasoning'],
    models: ['gpt-4o', 'gpt-4o-mini', 'o4-mini']
  },
  {
    code: 'anthropic',
    name: 'Anthropic',
    icon: 'sparkles',
    category: 'vendor',
    description: 'Anthropic Claude API.',
    baseUrl: 'https://api.anthropic.com/v1',
    protocol: 'anthropic-messages',
    providerType: 'COMMERCIAL',
    capabilities: ['text', 'image', 'tools', 'reasoning'],
    models: ['claude-sonnet-4-0', 'claude-3-7-sonnet-latest']
  },
  {
    code: 'deepseek',
    name: 'DeepSeek',
    icon: 'brain',
    category: 'vendor',
    description: 'DeepSeek OpenAI-compatible API.',
    baseUrl: 'https://api.deepseek.com/v1',
    protocol: 'openai-chat',
    providerType: 'COMMERCIAL',
    capabilities: ['text', 'tools', 'reasoning'],
    models: ['deepseek-chat', 'deepseek-reasoner']
  },
  {
    code: 'moonshot',
    name: 'Moonshot',
    icon: 'moon',
    category: 'vendor',
    description: 'Moonshot AI Kimi OpenAI-compatible API.',
    baseUrl: 'https://api.moonshot.cn/v1',
    protocol: 'openai-chat',
    providerType: 'COMMERCIAL',
    capabilities: ['text', 'tools', 'reasoning'],
    models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k']
  },
  {
    code: 'google-gemini',
    name: 'Google Gemini',
    icon: 'globe',
    category: 'cloud',
    description: 'Google Gemini OpenAI-compatible endpoint.',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    protocol: 'openai-chat',
    providerType: 'COMMERCIAL',
    capabilities: ['text', 'image', 'tools'],
    models: ['gemini-2.0-flash', 'gemini-2.5-pro']
  },
  {
    code: 'dashscope',
    name: 'Aliyun DashScope',
    icon: 'cloud',
    category: 'cloud',
    description: 'Aliyun Qwen OpenAI-compatible endpoint.',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    protocol: 'openai-chat',
    providerType: 'COMMERCIAL',
    capabilities: ['text', 'tools', 'reasoning'],
    models: ['qwen-max', 'qwen-plus', 'qwen-turbo']
  },
  {
    code: 'ollama',
    name: 'Ollama',
    icon: 'terminal',
    category: 'local',
    description: 'Local Ollama OpenAI-compatible API.',
    baseUrl: 'http://127.0.0.1:11434/v1',
    protocol: 'openai-chat',
    providerType: 'LOCAL',
    capabilities: ['text', 'tools'],
    models: ['llama3.1', 'qwen2.5', 'deepseek-r1']
  },
  {
    code: 'openai-relay',
    name: 'OpenAI 中转',
    icon: 'share',
    category: 'relay',
    description: 'Generic OpenAI-compatible relay endpoint.',
    baseUrl: 'https://relay.example.com/v1',
    protocol: 'openai-chat',
    providerType: 'RELAY',
    capabilities: ['text', 'tools'],
    models: ['gpt-4o-mini']
  }
]

export function providerTemplates(context) {
  const region = context?.config?.region ?? 'global'
  if (region === 'cn') {
    return TEMPLATES.filter((template) => template.category !== 'vendor' || ['deepseek', 'moonshot', 'dashscope'].includes(template.code))
  }
  return TEMPLATES
}

export function diagnostics(context) {
  return {
    region: context?.config?.region ?? 'global',
    templateCount: providerTemplates(context).length,
    hasSharedApiKey: typeof context?.secrets?.apiKey === 'string' && context.secrets.apiKey.length > 0
  }
}
