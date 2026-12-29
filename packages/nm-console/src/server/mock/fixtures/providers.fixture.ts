import type { ProviderRecord } from '../../provider/domain/vo/provider.vo.js'

/** Deterministic provider seed data (no real secrets). */
export function createProviderFixtures(): ProviderRecord[] {
  const base = {
    lastTest: null,
    capabilities: [] as string[],
    routes: { total: 0, enabled: 0 },
    routeSummary: '未关联路由',
    modelCount: 0,
    enabledModelCount: 0,
    available: false,
    availableModelCount: 0,
    capabilityExtension: '',
    createdAt: '2026-09-18 10:00',
    updatedAt: '2026-09-20 09:30',
    operator: 'admin'
  }
  return [
    {
      ...base,
      code: 'openai',
      name: 'OpenAI',
      displayName: 'OpenAI',
      icon: 'zap',
      providerType: 'CLOUD',
      protocol: 'openai-responses',
      family: 'openai',
      status: 'enabled',
      keyStatus: 'configured',
      baseUrl: 'https://api.openai.com/v1',
      region: 'us-east-1',
      timeout: 60000,
      proxy: '',
      maskedKey: '•••••••• (v2)',
      lastTest: { ok: true, detail: '连接正常，平均延迟 362ms', time: '2026-09-20 09:30' },
      capabilities: ['text', 'vision', 'tools', 'reasoning'],
      description: 'OpenAI 官方兼容接入，支持 Responses / Chat Completions。',
      upstreamEndpoint: 'https://api.openai.com/v1',
      secretLastRotatedAt: '2026-09-19 15:12',
      advanced: {
        keyItems: [
          { id: 'key-openai-1', name: '主密钥', masked: 'sk-••••••••4f2a', enabled: true },
          { id: 'key-openai-2', name: '备用密钥', masked: 'sk-••••••••9b1c', enabled: true },
          { id: 'key-openai-3', name: '测试密钥', masked: 'sk-••••••••c7d3', enabled: false }
        ]
      }
    },
    {
      ...base,
      code: 'anthropic',
      name: 'Anthropic',
      displayName: 'Anthropic',
      icon: 'sparkles',
      providerType: 'CLOUD',
      protocol: 'anthropic-messages',
      family: 'anthropic',
      status: 'enabled',
      keyStatus: 'configured',
      baseUrl: 'https://api.anthropic.com/v1',
      region: 'us-west-2',
      timeout: 60000,
      proxy: '',
      maskedKey: '•••••••• (v1)',
      lastTest: { ok: true, detail: '连接正常，平均延迟 488ms', time: '2026-09-21 11:05' },
      capabilities: ['text', 'vision', 'tools', 'reasoning'],
      description: 'Claude 系列模型供应商。',
      upstreamEndpoint: 'https://api.anthropic.com/v1',
      secretLastRotatedAt: '2026-09-21 11:05'
    },
    {
      ...base,
      code: 'dashscope',
      name: '阿里云百炼',
      displayName: '阿里云百炼',
      icon: 'cloud',
      providerType: 'CLOUD',
      protocol: 'openai-completions',
      family: 'dashscope',
      status: 'enabled',
      keyStatus: 'pending',
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      region: 'cn-hangzhou',
      timeout: 60000,
      proxy: '',
      maskedKey: '待配置',
      capabilities: ['text', 'vision', 'embedding'],
      description: '阿里云百炼 OpenAI 兼容端点（凭证待补全）。',
      upstreamEndpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1'
    },
    {
      ...base,
      code: 'deepseek',
      name: 'DeepSeek',
      displayName: 'DeepSeek',
      icon: 'brain',
      providerType: 'CLOUD',
      protocol: 'openai-completions',
      family: 'deepseek',
      status: 'enabled',
      keyStatus: 'configured',
      baseUrl: 'https://api.deepseek.com/v1',
      region: 'cn-beijing',
      timeout: 60000,
      proxy: '',
      maskedKey: '•••••••• (v1)',
      lastTest: { ok: true, detail: '连接正常，平均延迟 290ms', time: '2026-09-22 08:45' },
      capabilities: ['text', 'reasoning', 'tools'],
      description: 'DeepSeek 推理与对话模型。',
      upstreamEndpoint: 'https://api.deepseek.com/v1',
      secretLastRotatedAt: '2026-09-22 08:45',
      advanced: {
        keyItems: [
          { id: 'key-deepseek-1', name: '主密钥', masked: 'sk-••••••••a81e', enabled: true }
        ]
      }
    },
    {
      ...base,
      code: 'moonshot',
      name: '月之暗面',
      displayName: '月之暗面',
      icon: 'moon',
      providerType: 'CLOUD',
      protocol: 'openai-completions',
      family: 'moonshot',
      status: 'disabled',
      keyStatus: 'none',
      baseUrl: 'https://api.moonshot.cn/v1',
      region: 'cn-beijing',
      timeout: 60000,
      proxy: '',
      maskedKey: '—',
      capabilities: ['text'],
      description: 'Kimi 系列模型供应商（暂未启用）。',
      upstreamEndpoint: 'https://api.moonshot.cn/v1'
    },
    {
      ...base,
      code: 'ollama',
      name: '本地 Ollama',
      displayName: '本地 Ollama',
      icon: 'terminal',
      providerType: 'PRIVATE',
      protocol: 'openai-completions',
      family: 'ollama',
      status: 'disabled',
      keyStatus: 'none',
      baseUrl: 'http://127.0.0.1:11434/v1',
      region: 'local',
      timeout: 30000,
      proxy: '',
      maskedKey: '—',
      capabilities: ['text', 'embedding'],
      description: '本地私有化部署推理端点。',
      upstreamEndpoint: 'http://127.0.0.1:11434/v1'
    }
  ]
}
