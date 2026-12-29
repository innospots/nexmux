import type { ProviderTemplateCategory } from '../../provider/domain/vo/provider.vo.js'

export interface ProviderTemplateSeed {
  code: string
  name: string
  icon: string
  category: ProviderTemplateCategory
  description: string
  baseUrl: string
  protocol: string
  providerType: string
  capabilities: string[]
  models: string[]
}

export const PROVIDER_CATEGORY_LABELS: Record<ProviderTemplateCategory, string> = {
  vendor: '模型厂商',
  cloud: '云平台',
  relay: '聚合与中转',
  local: '本机与私有化'
}

export const PROVIDER_PROTOCOL_LABELS: Record<string, string> = {
  'openai-completions': 'OpenAI 兼容',
  'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic 兼容',
  'google-generative-ai': 'Gemini 兼容',
  'azure-openai-responses': 'Azure OpenAI',
  'bedrock-converse-stream': 'AWS Bedrock',
  'google-vertex': 'Google Vertex AI',
  'typesafe-system-one': 'System One'
}

/** Curated list of mainstream providers with preconfigured basics (icon, endpoint, protocol, models). */
export function createProviderTemplateFixtures(): ProviderTemplateSeed[] {
  return [
    {
      code: 'openai',
      name: 'OpenAI',
      icon: 'zap',
      category: 'vendor',
      description: 'OpenAI 官方 API，GPT 与推理模型系列。',
      baseUrl: 'https://api.openai.com/v1',
      protocol: 'openai-responses',
      providerType: 'CLOUD',
      capabilities: ['text', 'vision', 'tools', 'reasoning'],
      models: ['gpt-4o', 'gpt-4.1', 'o4-mini']
    },
    {
      code: 'anthropic',
      name: 'Anthropic',
      icon: 'sparkles',
      category: 'vendor',
      description: 'Claude 系列模型，长上下文与代码能力突出。',
      baseUrl: 'https://api.anthropic.com/v1',
      protocol: 'anthropic-messages',
      providerType: 'CLOUD',
      capabilities: ['text', 'vision', 'tools', 'reasoning'],
      models: ['claude-sonnet-4', 'claude-opus-4']
    },
    {
      code: 'google-gemini',
      name: 'Google Gemini',
      icon: 'globe',
      category: 'vendor',
      description: 'Google Gemini 原生多模态模型系列。',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      protocol: 'google-generative-ai',
      providerType: 'CLOUD',
      capabilities: ['text', 'vision', 'tools', 'reasoning'],
      models: ['gemini-2.5-pro', 'gemini-2.5-flash']
    },
    {
      code: 'deepseek',
      name: 'DeepSeek',
      icon: 'brain',
      category: 'vendor',
      description: 'DeepSeek 对话与推理模型，高性价比。',
      baseUrl: 'https://api.deepseek.com/v1',
      protocol: 'openai-completions',
      providerType: 'CLOUD',
      capabilities: ['text', 'reasoning', 'tools'],
      models: ['deepseek-chat', 'deepseek-reasoner']
    },
    {
      code: 'xai',
      name: 'xAI',
      icon: 'rocket',
      category: 'vendor',
      description: 'Grok 系列大模型，支持推理与实时信息。',
      baseUrl: 'https://api.x.ai/v1',
      protocol: 'openai-completions',
      providerType: 'CLOUD',
      capabilities: ['text', 'vision', 'tools', 'reasoning'],
      models: ['grok-4', 'grok-3-mini']
    },
    {
      code: 'mistral',
      name: 'Mistral AI',
      icon: 'layers',
      category: 'vendor',
      description: 'Mistral 与 Codestral 模型系列。',
      baseUrl: 'https://api.mistral.ai/v1',
      protocol: 'openai-completions',
      providerType: 'CLOUD',
      capabilities: ['text', 'tools'],
      models: ['mistral-large-latest', 'codestral-latest']
    },
    {
      code: 'moonshot',
      name: '月之暗面 Kimi',
      icon: 'moon',
      category: 'vendor',
      description: 'Kimi 长文本对话与推理模型。',
      baseUrl: 'https://api.moonshot.cn/v1',
      protocol: 'openai-completions',
      providerType: 'CLOUD',
      capabilities: ['text', 'reasoning', 'tools'],
      models: ['kimi-k2-turbo-preview', 'kimi-k2-0711-preview']
    },
    {
      code: 'zhipu',
      name: '智谱 GLM',
      icon: 'brain',
      category: 'vendor',
      description: '智谱 GLM 系列通用与推理模型。',
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      protocol: 'openai-completions',
      providerType: 'CLOUD',
      capabilities: ['text', 'vision', 'tools', 'reasoning'],
      models: ['glm-4.5', 'glm-4.5-air']
    },
    {
      code: 'minimax',
      name: 'MiniMax',
      icon: 'star',
      category: 'vendor',
      description: 'MiniMax 文本与多模态模型。',
      baseUrl: 'https://api.minimax.chat/v1',
      protocol: 'openai-completions',
      providerType: 'CLOUD',
      capabilities: ['text', 'reasoning'],
      models: ['MiniMax-M1', 'MiniMax-Text-01']
    },
    {
      code: 'dashscope',
      name: '阿里云百炼',
      icon: 'cloud',
      category: 'vendor',
      description: '通义千问系列模型，OpenAI 兼容端点。',
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      protocol: 'openai-completions',
      providerType: 'CLOUD',
      capabilities: ['text', 'vision', 'embedding'],
      models: ['qwen-max', 'qwen-plus', 'qwen-vl-max']
    },
    {
      code: 'volcengine-ark',
      name: '火山方舟',
      icon: 'sun',
      category: 'vendor',
      description: '豆包等火山方舟模型服务。',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      protocol: 'openai-completions',
      providerType: 'CLOUD',
      capabilities: ['text', 'vision', 'tools'],
      models: ['doubao-seed-1.6', 'doubao-1.5-pro']
    },
    {
      code: 'baidu-qianfan',
      name: '百度千帆',
      icon: 'cloud',
      category: 'vendor',
      description: '文心系列模型与千帆 ModelBuilder。',
      baseUrl: 'https://qianfan.baidubce.com/v2',
      protocol: 'openai-completions',
      providerType: 'CLOUD',
      capabilities: ['text', 'embedding'],
      models: ['ernie-4.5-turbo', 'ernie-x1-turbo']
    },
    {
      code: 'tencent-hunyuan',
      name: '腾讯混元',
      icon: 'cloud',
      category: 'vendor',
      description: '腾讯混元大模型 OpenAI 兼容接口。',
      baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
      protocol: 'openai-completions',
      providerType: 'CLOUD',
      capabilities: ['text', 'vision', 'tools'],
      models: ['hunyuan-turbos-latest', 'hunyuan-t1-latest']
    },
    {
      code: 'azure-openai',
      name: 'Azure OpenAI',
      icon: 'layers',
      category: 'cloud',
      description: '微软 Azure 托管的 OpenAI 模型服务。',
      baseUrl: 'https://YOUR-RESOURCE.openai.azure.com/openai/v1',
      protocol: 'azure-openai-responses',
      providerType: 'CLOUD',
      capabilities: ['text', 'vision', 'tools'],
      models: ['gpt-4o', 'gpt-4.1-mini']
    },
    {
      code: 'aws-bedrock',
      name: 'Amazon Bedrock',
      icon: 'layers',
      category: 'cloud',
      description: 'AWS Bedrock 托管的多厂商模型服务。',
      baseUrl: 'https://bedrock-runtime.us-east-1.amazonaws.com',
      protocol: 'bedrock-converse-stream',
      providerType: 'CLOUD',
      capabilities: ['text', 'vision', 'tools'],
      models: ['anthropic.claude-sonnet-4', 'meta.llama4-maverick']
    },
    {
      code: 'google-vertex',
      name: 'Google Vertex AI',
      icon: 'globe',
      category: 'cloud',
      description: 'Google Cloud Vertex AI 模型托管服务。',
      baseUrl: 'https://us-central1-aiplatform.googleapis.com',
      protocol: 'google-vertex',
      providerType: 'CLOUD',
      capabilities: ['text', 'vision', 'tools'],
      models: ['gemini-2.5-pro', 'gemini-2.5-flash']
    },
    {
      code: 'ollama-cloud',
      name: 'Ollama Cloud',
      icon: 'cloud',
      category: 'cloud',
      description: 'Ollama 官方托管模型服务。',
      baseUrl: 'https://ollama.com/v1',
      protocol: 'openai-completions',
      providerType: 'CLOUD',
      capabilities: ['text', 'tools'],
      models: ['gpt-oss:120b', 'qwen3-coder:480b']
    },
    {
      code: 'openrouter',
      name: 'OpenRouter',
      icon: 'share',
      category: 'relay',
      description: '一个密钥聚合访问数百个模型供应商。',
      baseUrl: 'https://openrouter.ai/api/v1',
      protocol: 'openai-completions',
      providerType: 'COMMERCIAL',
      capabilities: ['text', 'vision', 'tools', 'reasoning'],
      models: ['openai/gpt-4o', 'anthropic/claude-sonnet-4', 'deepseek/deepseek-r1']
    },
    {
      code: 'siliconflow',
      name: '硅基流动 SiliconFlow',
      icon: 'sparkles',
      category: 'relay',
      description: '国内聚合推理平台，覆盖主流开源模型。',
      baseUrl: 'https://api.siliconflow.cn/v1',
      protocol: 'openai-completions',
      providerType: 'COMMERCIAL',
      capabilities: ['text', 'embedding', 'reasoning'],
      models: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen3-235B']
    },
    {
      code: 'aihubmix',
      name: 'AiHubMix',
      icon: 'layers',
      category: 'relay',
      description: '多模型聚合网关，兼容 OpenAI 协议。',
      baseUrl: 'https://aihubmix.com/v1',
      protocol: 'openai-completions',
      providerType: 'COMMERCIAL',
      capabilities: ['text', 'vision', 'tools'],
      models: ['gpt-4o', 'claude-sonnet-4', 'gemini-2.5-pro']
    },
    {
      code: '302ai',
      name: '302.AI',
      icon: 'layers',
      category: 'relay',
      description: '按需付费的一站式 AI 聚合平台。',
      baseUrl: 'https://api.302.ai/v1',
      protocol: 'openai-completions',
      providerType: 'COMMERCIAL',
      capabilities: ['text', 'vision', 'tools'],
      models: ['gpt-4.1', 'claude-sonnet-4', 'deepseek-chat']
    },
    {
      code: 'together-ai',
      name: 'Together AI',
      icon: 'users',
      category: 'relay',
      description: '开源模型推理与微调云平台。',
      baseUrl: 'https://api.together.xyz/v1',
      protocol: 'openai-completions',
      providerType: 'CLOUD',
      capabilities: ['text', 'tools', 'reasoning'],
      models: ['meta-llama/Llama-4-Maverick', 'deepseek-ai/DeepSeek-R1']
    },
    {
      code: 'groq',
      name: 'Groq',
      icon: 'gauge',
      category: 'relay',
      description: '超低延迟推理云，支持主流开源模型。',
      baseUrl: 'https://api.groq.com/openai/v1',
      protocol: 'openai-completions',
      providerType: 'CLOUD',
      capabilities: ['text', 'tools'],
      models: ['llama-3.3-70b-versatile', 'qwen-qwq-32b']
    },
    {
      code: 'fireworks-ai',
      name: 'Fireworks AI',
      icon: 'sun',
      category: 'relay',
      description: '面向生产的高性能模型推理平台。',
      baseUrl: 'https://api.fireworks.ai/inference/v1',
      protocol: 'openai-completions',
      providerType: 'CLOUD',
      capabilities: ['text', 'tools'],
      models: ['accounts/fireworks/models/llama-v3p3-70b', 'accounts/fireworks/models/deepseek-r1']
    },
    {
      code: 'nvidia-nim',
      name: 'NVIDIA NIM',
      icon: 'brain',
      category: 'relay',
      description: 'NVIDIA 托管的优化推理微服务。',
      baseUrl: 'https://integrate.api.nvidia.com/v1',
      protocol: 'openai-completions',
      providerType: 'CLOUD',
      capabilities: ['text', 'vision'],
      models: ['meta/llama-3.3-70b-instruct', 'deepseek-ai/deepseek-r1']
    },
    {
      code: 'vercel-gateway',
      name: 'Vercel AI Gateway',
      icon: 'zap',
      category: 'relay',
      description: 'Vercel 提供的统一模型网关。',
      baseUrl: 'https://ai-gateway.vercel.sh/v1',
      protocol: 'openai-completions',
      providerType: 'CLOUD',
      capabilities: ['text', 'tools'],
      models: ['openai/gpt-4o', 'anthropic/claude-sonnet-4']
    },
    {
      code: 'ollama',
      name: '本地 Ollama',
      icon: 'terminal',
      category: 'local',
      description: '本机或内网 Ollama 推理服务。',
      baseUrl: 'http://127.0.0.1:11434/v1',
      protocol: 'openai-completions',
      providerType: 'PRIVATE',
      capabilities: ['text', 'embedding'],
      models: ['llama3.3', 'qwen2.5-coder']
    },
    {
      code: 'lm-studio',
      name: 'LM Studio',
      icon: 'terminal',
      category: 'local',
      description: '桌面端本地模型推理服务，OpenAI 兼容。',
      baseUrl: 'http://127.0.0.1:1234/v1',
      protocol: 'openai-completions',
      providerType: 'PRIVATE',
      capabilities: ['text'],
      models: ['qwen2.5-7b-instruct', 'llama-3.2-3b-instruct']
    },
    {
      code: 'vllm',
      name: 'vLLM',
      icon: 'terminal',
      category: 'local',
      description: '高性能自托管推理引擎，OpenAI 兼容。',
      baseUrl: 'http://127.0.0.1:8000/v1',
      protocol: 'openai-completions',
      providerType: 'PRIVATE',
      capabilities: ['text', 'tools'],
      models: ['Qwen/Qwen3-32B', 'meta-llama/Llama-3.1-8B']
    },
    {
      code: 'llamacpp',
      name: 'llama.cpp',
      icon: 'terminal',
      category: 'local',
      description: '轻量本地 GGUF 模型推理服务。',
      baseUrl: 'http://127.0.0.1:8080/v1',
      protocol: 'openai-completions',
      providerType: 'PRIVATE',
      capabilities: ['text'],
      models: ['local-gguf-model']
    },
    {
      code: 'gpustack',
      name: 'GPUStack',
      icon: 'layers',
      category: 'local',
      description: '开源 GPU 集群模型管理与推理平台。',
      baseUrl: 'http://127.0.0.1:8080/v1',
      protocol: 'openai-completions',
      providerType: 'PRIVATE',
      capabilities: ['text', 'embedding'],
      models: ['qwen3-32b', 'deepseek-r1-distill']
    }
  ]
}
