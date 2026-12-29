import type { RouteRecord, RouteVersionVo } from '../../route/domain/vo/route.vo.js'

/** Deterministic route seed data. */
export function createRouteFixtures(): { routes: RouteRecord[]; versions: Record<string, RouteVersionVo[]> } {
  const routes: RouteRecord[] = [
    {
      id: 'rt-general-chat',
      code: 'general-chat',
      name: '通用对话路由',
      type: 'single',
      typeLabel: '单模型',
      alias: 'general',
      tags: ['general', 'default'],
      tagsText: 'general · default',
      description: '默认通用对话入口，路由至 OpenAI o4-mini。',
      status: 'enabled',
      statusLabel: '启用',
      path: '/v1/chat/completions',
      protocol: 'OpenAI / Chat Completions',
      operation: 'chat.completions',
      strategy: 'FIXED',
      strategyLabel: '固定',
      strategySummary: '固定 (FIXED)',
      stickySession: false,
      healthFilter: true,
      models: [
        {
          modelCode: 'openai~o4-mini',
          modelName: 'o4-mini',
          providerSummary: 'OpenAI · o4-mini',
          weight: 100,
          priority: 'P0',
          costRate: null,
          billingRate: null,
          status: 'enabled'
        }
      ],
      entrySummary: '/v1/chat/completions · OpenAI / Chat Completions',
      policySummary: '1 模型 · 固定',
      enabledModelCount: 1,
      weightTotal: 100,
      createdAt: '2026-09-18 10:20',
      updatedAt: '2026-09-20 11:10',
      shortDate: '09-20',
      operator: 'admin',
      publishedBy: 'admin',
      publishedRouteSpec: { alias: 'general', ingress: '/v1/chat/completions', strategyType: 'FIXED' },
      hasUnpublishedChanges: false
    },
    {
      id: 'rt-finance-pool',
      code: 'finance-pool',
      name: '金融多模型池',
      type: 'pool',
      typeLabel: '多模型池',
      alias: 'finance',
      tags: ['finance', 'pool'],
      tagsText: 'finance · pool',
      description: '按权重混合 OpenAI 与 Anthropic，用于金融问答。',
      status: 'enabled',
      statusLabel: '启用',
      path: '/v1/chat/completions',
      protocol: 'OpenAI / Chat Completions',
      operation: 'chat.completions',
      strategy: 'WEIGHTED',
      strategyLabel: '加权',
      strategySummary: '加权 (WEIGHTED)',
      stickySession: true,
      healthFilter: true,
      models: [
        {
          modelCode: 'openai~gpt-4o',
          modelName: 'gpt-4o',
          providerSummary: 'OpenAI · gpt-4o',
          weight: 70,
          priority: 'P0',
          costRate: 1,
          billingRate: 1.2,
          status: 'enabled'
        },
        {
          modelCode: 'anthropic~claude-sonnet-4',
          modelName: 'Claude Sonnet 4',
          providerSummary: 'Anthropic · claude-sonnet-4-20250514',
          weight: 30,
          priority: 'P1',
          costRate: 1.1,
          billingRate: 1.3,
          status: 'enabled'
        }
      ],
      entrySummary: '/v1/chat/completions · OpenAI / Chat Completions',
      policySummary: '2 模型 · 加权',
      enabledModelCount: 2,
      weightTotal: 100,
      createdAt: '2026-09-19 09:00',
      updatedAt: '2026-09-21 14:20',
      shortDate: '09-21',
      operator: 'admin',
      publishedBy: 'admin',
      publishedRouteSpec: { alias: 'finance', ingress: '/v1/chat/completions', strategyType: 'WEIGHTED' },
      hasUnpublishedChanges: true
    },
    {
      id: 'rt-code-review',
      code: 'code-review',
      name: '代码审查草稿',
      type: 'single',
      typeLabel: '单模型',
      alias: 'code-review',
      tags: ['coding'],
      tagsText: 'coding',
      description: '面向代码审查场景的草稿路由。',
      status: 'draft',
      statusLabel: '草稿',
      path: '/v1/responses',
      protocol: 'OpenAI / Responses',
      operation: 'responses',
      strategy: 'PRIORITY',
      strategyLabel: '优先级',
      strategySummary: '优先级 (PRIORITY)',
      stickySession: false,
      healthFilter: true,
      models: [
        {
          modelCode: 'deepseek~deepseek-r1',
          modelName: 'DeepSeek R1',
          providerSummary: 'DeepSeek · deepseek-reasoner',
          weight: 100,
          priority: 'P0',
          costRate: null,
          billingRate: null,
          status: 'enabled'
        }
      ],
      entrySummary: '/v1/responses · OpenAI / Responses',
      policySummary: '1 模型 · 优先级',
      enabledModelCount: 1,
      weightTotal: 100,
      createdAt: '2026-09-22 10:15',
      updatedAt: '2026-09-22 10:15',
      shortDate: '09-22',
      operator: 'admin',
      publishedBy: '',
      publishedRouteSpec: null,
      hasUnpublishedChanges: true
    },
    {
      id: 'rt-legacy-embed',
      code: 'legacy-embed',
      name: '旧版向量路由',
      type: 'single',
      typeLabel: '单模型',
      alias: 'embed',
      tags: ['embedding', 'legacy'],
      tagsText: 'embedding · legacy',
      description: '已停用的旧向量化入口。',
      status: 'disabled',
      statusLabel: '停用',
      path: '/v1/embeddings',
      protocol: 'OpenAI / Embeddings',
      operation: 'embeddings',
      strategy: 'ROUND_ROBIN',
      strategyLabel: '轮询',
      strategySummary: '轮询 (ROUND_ROBIN)',
      stickySession: false,
      healthFilter: false,
      models: [
        {
          modelCode: 'dashscope~text-embedding-v4',
          modelName: 'text-embedding-v4',
          providerSummary: '阿里云百炼 · text-embedding-v4',
          weight: 100,
          priority: 'P0',
          costRate: null,
          billingRate: null,
          status: 'disabled'
        }
      ],
      entrySummary: '/v1/embeddings · OpenAI / Embeddings',
      policySummary: '1 模型 · 轮询',
      enabledModelCount: 0,
      weightTotal: 100,
      createdAt: '2026-09-10 08:00',
      updatedAt: '2026-09-15 16:45',
      shortDate: '09-15',
      operator: 'admin',
      publishedBy: 'admin',
      publishedRouteSpec: { alias: 'embed', ingress: '/v1/embeddings', strategyType: 'ROUND_ROBIN' },
      hasUnpublishedChanges: false
    }
  ]

  const versions: Record<string, RouteVersionVo[]> = {
    'general-chat': [
      { version: 'v1', createdAt: '2026-09-18 10:20', operator: 'admin', summary: '首次发布', status: 'published', snapshot: { strategyType: 'FIXED' } },
      { version: 'v2', createdAt: '2026-09-20 11:10', operator: 'admin', summary: '更新描述与健康过滤', status: 'published', snapshot: { strategyType: 'FIXED', healthFilter: true } }
    ],
    'finance-pool': [
      { version: 'v1', createdAt: '2026-09-19 09:00', operator: 'admin', summary: '首次发布：多模型加权', status: 'published', snapshot: { strategyType: 'WEIGHTED' } },
      { version: 'v2', createdAt: '2026-09-21 14:20', operator: 'admin', summary: '草稿：调整权重', status: 'draft', snapshot: { strategyType: 'WEIGHTED' } }
    ]
  }
  return { routes, versions }
}
