import type {
  RouteDecisionVo,
  RouteGroupEntranceVo,
  RouteGroupMetricsVo,
  RouteGroupRecord,
  RouteGroupRouteVo,
  RouteGroupTemplateVo,
  RouteMetricSeed
} from '../../route/domain/vo/route-group.vo.js'

const ROUTE_METRICS: Record<string, RouteMetricSeed> = {
  'general-chat': {
    routeCode: 'general-chat',
    requests24h: 616,
    successRate: 98.7,
    avgLatencyMs: 402,
    p95LatencyMs: 810,
    failoverRate: 0.9,
    tokensText: '1.42M',
    costText: '$2.19'
  },
  'finance-pool': {
    routeCode: 'finance-pool',
    requests24h: 504,
    successRate: 99.1,
    avgLatencyMs: 438,
    p95LatencyMs: 860,
    failoverRate: 1.4,
    tokensText: '1.78M',
    costText: '$2.41'
  },
  'code-review': {
    routeCode: 'code-review',
    requests24h: 164,
    successRate: 98.2,
    avgLatencyMs: 512,
    p95LatencyMs: 1180,
    failoverRate: 2.1,
    tokensText: '612.4K',
    costText: '$0.48'
  },
  'legacy-embed': {
    routeCode: 'legacy-embed',
    requests24h: 0,
    successRate: 0,
    avgLatencyMs: 0,
    p95LatencyMs: 0,
    failoverRate: 0,
    tokensText: '—',
    costText: '$0.00'
  }
}

const ENTRANCES: Record<string, RouteGroupEntranceVo> = {
  'mobile-app': {
    code: 'mobile-app',
    name: '移动 App 网关入口',
    customerName: '星河科技',
    gatewayTypeLabel: 'OpenAI Chat',
    entryUrl: 'https://api.nexmux.local/gw/mobile-app/v1',
    status: 'enabled',
    statusLabel: '启用'
  },
  'web-portal': {
    code: 'web-portal',
    name: 'Web 门户网关入口',
    customerName: '星河科技',
    gatewayTypeLabel: 'OpenAI Responses',
    entryUrl: 'https://api.nexmux.local/gw/web-portal/v1',
    status: 'enabled',
    statusLabel: '启用'
  },
  'agent-bot': {
    code: 'agent-bot',
    name: 'Agent 机器人网关入口',
    customerName: '轻舟数据',
    gatewayTypeLabel: 'OpenAI Chat',
    entryUrl: 'https://api.nexmux.local/gw/agent-bot/v1',
    status: 'enabled',
    statusLabel: '启用'
  },
  'data-job': {
    code: 'data-job',
    name: '数据批处理网关入口',
    customerName: '轻舟数据',
    gatewayTypeLabel: 'OpenAI Embeddings',
    entryUrl: 'https://api.nexmux.local/gw/data-job/v1',
    status: 'disabled',
    statusLabel: '停用'
  }
}

const ROUTE_META: Record<string, { name: string; alias: string; typeLabel: string }> = {
  'general-chat': { name: '通用对话路由', alias: 'general', typeLabel: '单模型' },
  'finance-pool': { name: '金融多模型池', alias: 'finance', typeLabel: '多模型池' },
  'code-review': { name: '代码审查草稿', alias: 'code-review', typeLabel: '单模型' },
  'legacy-embed': { name: '旧版向量路由', alias: 'embed', typeLabel: '单模型' }
}

function routeRows(routeCodes: string[]): RouteGroupRouteVo[] {
  return routeCodes.map((routeCode, index) => {
    const meta = ROUTE_META[routeCode] ?? { name: routeCode, alias: routeCode, typeLabel: '路由' }
    const metric = ROUTE_METRICS[routeCode] ?? {
      routeCode,
      requests24h: 0,
      successRate: 0,
      avgLatencyMs: 0,
      p95LatencyMs: 0,
      failoverRate: 0,
      tokensText: '—',
      costText: '$0.00'
    }
    return {
      routeCode,
      routeName: meta.name,
      alias: meta.alias,
      typeLabel: meta.typeLabel,
      roleLabel: index === 0 ? '主路由' : '备用路由',
      weight: index === 0 ? 80 : 20,
      priority: index === 0 ? 'P0' : 'P1',
      status: routeCode === 'code-review' ? 'draft' : routeCode === 'legacy-embed' ? 'disabled' : 'enabled',
      statusLabel: routeCode === 'code-review' ? '草稿' : routeCode === 'legacy-embed' ? '停用' : '启用',
      health: routeCode === 'legacy-embed' ? 'down' : 'healthy',
      healthLabel: routeCode === 'legacy-embed' ? '停用' : '健康',
      requestsText: metric.requests24h === 0 ? '0' : metric.requests24h.toLocaleString('en-US'),
      successRateText: metric.requests24h === 0 ? '—' : `${metric.successRate}%`,
      avgLatencyText: metric.requests24h === 0 ? '—' : `${metric.avgLatencyMs}ms`
    }
  })
}

function entranceRows(entranceCodes: string[]): RouteGroupEntranceVo[] {
  return entranceCodes.flatMap((code) => (ENTRANCES[code] ? [ENTRANCES[code]] : []))
}

function metrics(input: {
  requests: number
  successRate: number
  avgLatency: number
  p95Latency: number
  tokens: string
  cost: string
  failovers: number
  failoverRate: string
}): RouteGroupMetricsVo {
  return {
    requests24h: input.requests,
    requestsText: input.requests.toLocaleString('en-US'),
    successRateText: input.requests === 0 ? '—' : `${input.successRate}%`,
    avgLatencyText: input.requests === 0 ? '—' : `${input.avgLatency}ms`,
    p95LatencyText: input.requests === 0 ? '—' : `${input.p95Latency}ms`,
    tokensText: input.tokens,
    costText: input.cost,
    failoverCount: input.failovers,
    failoverText: input.failoverRate
  }
}

export function createRouteGroupsFixture(): {
  groups: RouteGroupRecord[]
  templates: RouteGroupTemplateVo[]
  decisions: RouteDecisionVo[]
  routeMetrics: RouteMetricSeed[]
} {
  const decisions: RouteDecisionVo[] = [
    {
      id: 'dec-7f3a91c2',
      time: '12-28 15:42:18',
      gatewayEntrance: '移动 App 网关入口',
      customerName: '星河科技',
      routeGroupCode: 'enterprise-general',
      routeGroupName: '企业通用对话',
      routeCode: 'general-chat',
      routeName: '通用对话路由',
      model: 'o4-mini',
      provider: 'OpenAI',
      outcome: 'success',
      outcomeLabel: '成功',
      httpStatus: 200,
      latencyMs: 386,
      latencyText: '386ms',
      ttftText: '142ms',
      tokensText: '4.8K',
      fallbackLabel: '未切换',
      summary: '命中主路由 general-chat，OpenAI o4-mini 返回 200'
    },
    {
      id: 'dec-6d2b70aa',
      time: '12-28 15:41:52',
      gatewayEntrance: 'Web 门户网关入口',
      customerName: '星河科技',
      routeGroupCode: 'finance-prod',
      routeGroupName: '金融生产高可用',
      routeCode: 'finance-pool',
      routeName: '金融多模型池',
      model: 'gpt-4o',
      provider: 'OpenAI',
      outcome: 'fallback',
      outcomeLabel: 'Failover',
      httpStatus: 200,
      latencyMs: 612,
      latencyText: '612ms',
      ttftText: '248ms',
      tokensText: '7.2K',
      fallbackLabel: '主上游 502 → 切至备用',
      summary: '主路由超时自动切换至备用路由，最终 gpt-4o 返回 200'
    },
    {
      id: 'dec-5a8c04e1',
      time: '12-28 15:41:06',
      gatewayEntrance: 'Agent 机器人网关入口',
      customerName: '轻舟数据',
      routeGroupCode: 'cost-efficiency',
      routeGroupName: '成本优先测试',
      routeCode: 'general-chat',
      routeName: '通用对话路由',
      model: 'o4-mini',
      provider: 'OpenAI',
      outcome: 'success',
      outcomeLabel: '成功',
      httpStatus: 200,
      latencyMs: 428,
      latencyText: '428ms',
      ttftText: '171ms',
      tokensText: '3.4K',
      fallbackLabel: '未切换',
      summary: '低成本路由优先命中 general-chat，单次成本 $0.0031'
    },
    {
      id: 'dec-4c19d9b0',
      time: '12-28 15:40:37',
      gatewayEntrance: 'Web 门户网关入口',
      customerName: '星河科技',
      routeGroupCode: 'finance-prod',
      routeGroupName: '金融生产高可用',
      routeCode: 'finance-pool',
      routeName: '金融多模型池',
      model: 'claude-sonnet-4',
      provider: 'Anthropic',
      outcome: 'success',
      outcomeLabel: '成功',
      httpStatus: 200,
      latencyMs: 742,
      latencyText: '742ms',
      ttftText: '286ms',
      tokensText: '9.1K',
      fallbackLabel: '未切换',
      summary: '按权重分配给 Anthropic Claude Sonnet 4，缓存命中 61%'
    },
    {
      id: 'dec-3b07c6f4',
      time: '12-28 15:39:58',
      gatewayEntrance: 'Agent 机器人网关入口',
      customerName: '轻舟数据',
      routeGroupCode: 'cost-efficiency',
      routeGroupName: '成本优先测试',
      routeCode: 'code-review',
      routeName: '代码审查草稿',
      model: 'deepseek-r1',
      provider: 'DeepSeek',
      outcome: 'failed',
      outcomeLabel: '失败',
      httpStatus: 429,
      latencyMs: 102,
      latencyText: '102ms',
      ttftText: '—',
      tokensText: '0',
      fallbackLabel: '未找到可用备用路由',
      summary: '上游限流 429；路由组没有可用备用路由，请求失败'
    }
  ]

  const groups: RouteGroupRecord[] = [
    {
      id: 'rg-enterprise-general',
      code: 'enterprise-general',
      name: '企业通用对话',
      customerName: '星河科技',
      description: '面向企业客户的通用对话路由组：优先多模型池，异常时自动降级单模型。',
      strategy: 'PRIORITY',
      strategyLabel: '优先级',
      strategySummary: '优先级 · 主路由优先，失败自动降级',
      status: 'enabled',
      statusLabel: '启用',
      published: true,
      publishedAt: '2026-09-24 10:30',
      publishedBy: 'admin',
      routes: routeRows(['finance-pool', 'general-chat']),
      routeCodes: ['finance-pool', 'general-chat'],
      routeCount: 2,
      routeSummary: '金融多模型池 → 通用对话路由',
      gatewayEntrances: entranceRows(['mobile-app', 'web-portal']),
      entranceCodes: ['mobile-app', 'web-portal'],
      entranceCount: 2,
      entranceSummary: '移动 App、Web 门户',
      primaryRouteCode: 'finance-pool',
      fallbackRouteCode: 'general-chat',
      entranceCode: 'mobile-app',
      metrics: metrics({ requests: 864, successRate: 98.9, avgLatency: 412, p95Latency: 820, tokens: '1.82M', cost: '$4.12', failovers: 12, failoverRate: '1.4%' }),
      health: 'healthy',
      healthLabel: '健康',
      healthSummary: '主备路由均可用，最近 24 小时无持续错误',
      lastDecisionAt: '12-28 15:42:18',
      decisions: [decisions[0]!, decisions[1]!, decisions[3]!],
      tags: ['enterprise', 'priority'],
      tagsText: 'enterprise · priority',
      createdAt: '2026-09-23 14:10',
      updatedAt: '2026-09-24 10:30',
      operator: 'admin'
    },
    {
      id: 'rg-finance-prod',
      code: 'finance-prod',
      name: '金融生产高可用',
      customerName: '星河科技·金融事业部',
      description: '生产高可用路由组：主路由故障时自动切换备用路由，优先保障可用性。',
      strategy: 'FAILOVER',
      strategyLabel: '故障切换',
      strategySummary: 'Failover · 主路由不可用时自动切换',
      status: 'enabled',
      statusLabel: '启用',
      published: true,
      publishedAt: '2026-09-25 09:15',
      publishedBy: 'admin',
      routes: routeRows(['finance-pool', 'general-chat']),
      routeCodes: ['finance-pool', 'general-chat'],
      routeCount: 2,
      routeSummary: '金融多模型池 / 通用对话路由（备用）',
      gatewayEntrances: entranceRows(['web-portal', 'mobile-app']),
      entranceCodes: ['web-portal', 'mobile-app'],
      entranceCount: 2,
      entranceSummary: 'Web 门户、移动 App',
      primaryRouteCode: 'finance-pool',
      fallbackRouteCode: 'general-chat',
      entranceCode: 'web-portal',
      metrics: metrics({ requests: 412, successRate: 99.4, avgLatency: 388, p95Latency: 780, tokens: '1.12M', cost: '$2.45', failovers: 4, failoverRate: '1.0%' }),
      health: 'healthy',
      healthLabel: '健康',
      healthSummary: 'Failover 策略命中正常，最近切换耗时 612ms',
      lastDecisionAt: '12-28 15:41:52',
      decisions: [decisions[1]!, decisions[3]!],
      tags: ['finance', 'failover'],
      tagsText: 'finance · failover',
      createdAt: '2026-09-24 16:20',
      updatedAt: '2026-09-25 09:15',
      operator: 'admin'
    },
    {
      id: 'rg-cost-efficiency',
      code: 'cost-efficiency',
      name: '成本优先测试',
      customerName: '轻舟数据',
      description: '面向批处理与测试客户的低成本路由组，优先命中价格最低的可用路由。',
      strategy: 'CHEAPEST',
      strategyLabel: '成本优先',
      strategySummary: '成本最低 · 按计费单价与失败率排序',
      status: 'enabled',
      statusLabel: '启用',
      published: true,
      publishedAt: '2026-09-26 11:00',
      publishedBy: 'admin',
      routes: routeRows(['general-chat', 'code-review']),
      routeCodes: ['general-chat', 'code-review'],
      routeCount: 2,
      routeSummary: '通用对话路由 → 代码审查草稿（备用）',
      gatewayEntrances: entranceRows(['agent-bot']),
      entranceCodes: ['agent-bot'],
      entranceCount: 1,
      entranceSummary: 'Agent 机器人',
      primaryRouteCode: 'general-chat',
      fallbackRouteCode: 'code-review',
      entranceCode: 'agent-bot',
      metrics: metrics({ requests: 186, successRate: 96.2, avgLatency: 520, p95Latency: 1120, tokens: '468.2K', cost: '$0.96', failovers: 4, failoverRate: '2.2%' }),
      health: 'degraded',
      healthLabel: '降级',
      healthSummary: '备用路由 code-review 为草稿，主路由限流时无法切换',
      lastDecisionAt: '12-28 15:41:06',
      decisions: [decisions[2]!, decisions[4]!],
      tags: ['cost', 'batch'],
      tagsText: 'cost · batch',
      createdAt: '2026-09-26 10:20',
      updatedAt: '2026-09-26 11:00',
      operator: 'admin'
    },
    {
      id: 'rg-code-assistant',
      code: 'code-assistant',
      name: '研发代码助手',
      customerName: '内部研发团队',
      description: '代码审查与研发辅助路由组，按最快响应优先，当前尚未绑定网关入口。',
      strategy: 'FASTEST',
      strategyLabel: '最快响应',
      strategySummary: '最快响应 · 按 P95 延迟与可用性排序',
      status: 'draft',
      statusLabel: '草稿',
      published: false,
      publishedAt: '',
      publishedBy: '',
      routes: routeRows(['code-review']),
      routeCodes: ['code-review'],
      routeCount: 1,
      routeSummary: '代码审查草稿',
      gatewayEntrances: [],
      entranceCodes: [],
      entranceCount: 0,
      entranceSummary: '未绑定网关入口',
      primaryRouteCode: 'code-review',
      fallbackRouteCode: '',
      entranceCode: '',
      metrics: metrics({ requests: 0, successRate: 0, avgLatency: 0, p95Latency: 0, tokens: '—', cost: '$0.00', failovers: 0, failoverRate: '—' }),
      health: 'healthy',
      healthLabel: '待发布',
      healthSummary: '路由组尚未发布，绑定网关入口后即可对外提供调用',
      lastDecisionAt: '—',
      decisions: [],
      tags: ['coding', 'draft'],
      tagsText: 'coding · draft',
      createdAt: '2026-09-27 09:30',
      updatedAt: '2026-09-27 09:30',
      operator: 'admin'
    }
  ]

  const templates: RouteGroupTemplateVo[] = [
    {
      id: 'balanced',
      name: '均匀分担',
      description: '在多个可用路由与模型间按权重分流，适合通用客户入口。',
      strategy: 'BALANCED',
      strategyLabel: '均衡',
      routeCodes: ['general-chat', 'finance-pool'],
      routeSummary: '通用对话路由 + 金融多模型池',
      badge: '推荐'
    },
    {
      id: 'priority',
      name: '优先级优先',
      description: '优先命中主路由，失败时自动降级到备用路由。',
      strategy: 'PRIORITY',
      strategyLabel: '优先级',
      routeCodes: ['finance-pool', 'general-chat'],
      routeSummary: '金融多模型池 → 通用对话路由',
      badge: '常用'
    },
    {
      id: 'failover',
      name: '永不卡住',
      description: '主路由不可用或限流时自动切换备用路由，保障可用性。',
      strategy: 'FAILOVER',
      strategyLabel: '故障切换',
      routeCodes: ['finance-pool', 'general-chat', 'code-review'],
      routeSummary: '三路由自动切换',
      badge: '高可用'
    },
    {
      id: 'cheapest',
      name: '成本优先',
      description: '优先选择计费成本最低的可用路由，适合批处理客户。',
      strategy: 'CHEAPEST',
      strategyLabel: '成本优先',
      routeCodes: ['general-chat'],
      routeSummary: '通用对话路由',
      badge: '省钱'
    },
    {
      id: 'fastest',
      name: '最快响应',
      description: '按最近延迟表现选择最快可用路由，适合实时交互场景。',
      strategy: 'FASTEST',
      strategyLabel: '最快响应',
      routeCodes: ['general-chat', 'finance-pool'],
      routeSummary: '通用对话 / 金融多模型池',
      badge: '低延迟'
    }
  ]

  return { groups, templates, decisions, routeMetrics: Object.values(ROUTE_METRICS) }
}
