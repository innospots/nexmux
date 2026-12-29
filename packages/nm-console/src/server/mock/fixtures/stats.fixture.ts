import type {
  AvailabilityResult,
  ClientUsageRow,
  DashboardData,
  ModelUsageRow,
  ProviderUsageRow
} from '../../stats/domain/vo/stats.vo.js'

/** Deterministic dashboard and usage seed data. */
export function createDashboardFixture(): DashboardData {
  return {
    realtime: { rpm: 18, tpm: '12.4K' },
    metricKeys: {
      requests: ['requests'],
      tokens: ['tokens'],
      cost: ['cost'],
      latency: ['latency']
    },
    stats: {
      requests: '1,284',
      activeGateways: 3,
      tokens: '2.4M',
      successRate: '98.6',
      failures: '18',
      errorRate: '1.40',
      avgLatency: 412,
      cost: '$4.8216',
      avgCost: '$0.0038'
    },
    trend: [
      { t: '12-22', requests: 142, tokens: 0.22, cost: 0.42, latency: 398 },
      { t: '12-23', requests: 168, tokens: 0.27, cost: 0.51, latency: 412 },
      { t: '12-24', requests: 156, tokens: 0.25, cost: 0.48, latency: 405 },
      { t: '12-25', requests: 188, tokens: 0.31, cost: 0.61, latency: 432 },
      { t: '12-26', requests: 204, tokens: 0.36, cost: 0.72, latency: 424 },
      { t: '12-27', requests: 221, tokens: 0.41, cost: 0.83, latency: 436 },
      { t: '12-28', requests: 205, tokens: 0.38, cost: 0.79, latency: 410 }
    ],
    models: [
      { name: 'o4-mini', percent: 42 },
      { name: 'gpt-4o', percent: 26 },
      { name: 'Claude Sonnet 4', percent: 19 },
      { name: '其他', percent: 13 }
    ],
    gateways: [
      { name: '移动 App 网关入口', percent: 48 },
      { name: 'Web 门户网关入口', percent: 31 },
      { name: 'Agent 机器人网关入口', percent: 14 },
      { name: '其他', percent: 7 }
    ]
  }
}

function usageBase(input: {
  key: string
  requests: string
  inputCompact: string
  inputRaw: string
  outputCompact: string
  outputRaw: string
  standard: string
  billed: string
  cost: string
  avgBilled: string
}) {
  return {
    key: input.key,
    requests: input.requests,
    inputCompact: input.inputCompact,
    inputRaw: input.inputRaw,
    outputCompact: input.outputCompact,
    outputRaw: input.outputRaw,
    cacheHit: '18.4%',
    standard: input.standard,
    billed: input.billed,
    cost: input.cost,
    avgBilled: input.avgBilled,
    successRate: '98.6%',
    avgLatency: '412ms',
    ttft: '168ms',
    avgUpstream: '398ms',
    tps: '24.6',
    failoverRate: '1.2%',
    avgAttempts: '1.02'
  }
}

export function createModelUsageFixture(): { items: ModelUsageRow[]; summary: { standard: string; billed: string; cost: string }; total: number } {
  const items: ModelUsageRow[] = [
    { ...usageBase({ key: 'openai~o4-mini', requests: '539', inputCompact: '1.1M', inputRaw: '1,104,200', outputCompact: '920.4K', outputRaw: '920,418', standard: '$2.12', billed: '$2.56', cost: '$2.56', avgBilled: '$0.0047' }), model: 'o4-mini', route: 'general-chat' },
    { ...usageBase({ key: 'openai~gpt-4o', requests: '334', inputCompact: '680.2K', inputRaw: '680,240', outputCompact: '410.1K', outputRaw: '410,120', standard: '$1.62', billed: '$1.95', cost: '$1.95', avgBilled: '$0.0058' }), model: 'gpt-4o', route: 'finance-pool' },
    { ...usageBase({ key: 'anthropic~claude-sonnet-4', requests: '244', inputCompact: '512.8K', inputRaw: '512,804', outputCompact: '301.2K', outputRaw: '301,210', standard: '$1.01', billed: '$1.23', cost: '$1.23', avgBilled: '$0.0050' }), model: 'Claude Sonnet 4', route: 'finance-pool' },
    { ...usageBase({ key: 'deepseek~deepseek-r1', requests: '167', inputCompact: '221.0K', inputRaw: '221,040', outputCompact: '118.6K', outputRaw: '118,620', standard: '$0.34', billed: '$0.41', cost: '$0.41', avgBilled: '$0.0025' }), model: 'DeepSeek R1', route: 'code-review' }
  ]
  return { items, total: items.length, summary: { standard: '$5.09', billed: '$6.15', cost: '$6.15' } }
}

export function createProviderUsageFixture(): { items: ProviderUsageRow[]; summary: { standard: string; billed: string; cost: string }; total: number } {
  const items: ProviderUsageRow[] = [
    { ...usageBase({ key: 'openai', requests: '873', inputCompact: '1.8M', inputRaw: '1,784,440', outputCompact: '1.3M', outputRaw: '1,330,538', standard: '$3.74', billed: '$4.51', cost: '$4.51', avgBilled: '$0.0052' }), provider: 'OpenAI' },
    { ...usageBase({ key: 'anthropic', requests: '244', inputCompact: '512.8K', inputRaw: '512,804', outputCompact: '301.2K', outputRaw: '301,210', standard: '$1.01', billed: '$1.23', cost: '$1.23', avgBilled: '$0.0050' }), provider: 'Anthropic' },
    { ...usageBase({ key: 'deepseek', requests: '167', inputCompact: '221.0K', inputRaw: '221,040', outputCompact: '118.6K', outputRaw: '118,620', standard: '$0.34', billed: '$0.41', cost: '$0.41', avgBilled: '$0.0025' }), provider: 'DeepSeek' }
  ]
  return { items, total: items.length, summary: { standard: '$5.09', billed: '$6.15', cost: '$6.15' } }
}

export function createClientUsageFixture(): { items: ClientUsageRow[]; summary: { standard: string; billed: string; cost: string }; total: number } {
  const items: ClientUsageRow[] = [
    { ...usageBase({ key: 'mobile-app', requests: '616', inputCompact: '1.3M', inputRaw: '1,304,120', outputCompact: '940.0K', outputRaw: '940,002', standard: '$2.81', billed: '$3.37', cost: '$3.37', avgBilled: '$0.0055' }), code: 'mobile-app', name: '移动 App 网关入口', appKeyId: 'gw-ak-VHJTyOxe', quotaUsage: '2.2M/1.0M' },
    { ...usageBase({ key: 'web-portal', requests: '398', inputCompact: '820.4K', inputRaw: '820,402', outputCompact: '520.6K', outputRaw: '520,610', standard: '$1.72', billed: '$2.06', cost: '$2.06', avgBilled: '$0.0052' }), code: 'web-portal', name: 'Web 门户网关入口', appKeyId: 'gw-ak-WebPortal1', quotaUsage: '1.3M/1.0M' },
    { ...usageBase({ key: 'agent-bot', requests: '182', inputCompact: '312.0K', inputRaw: '312,040', outputCompact: '188.6K', outputRaw: '188,620', standard: '$0.56', billed: '$0.72', cost: '$0.72', avgBilled: '$0.0040' }), code: 'agent-bot', name: 'Agent 机器人网关入口', appKeyId: 'gw-ak-AgentBot01', quotaUsage: '500K/100K' }
  ]
  return { items, total: items.length, summary: { standard: '$5.09', billed: '$6.15', cost: '$6.15' } }
}

export function createAvailabilityFixture(): AvailabilityResult {
  return {
    providers: [
      { key: 'openai', provider: 'OpenAI', requests: '873', errors: '12', standard: '$3.74', billed: '$4.51', cost: '$4.51', successRate: '98.6%', avgLatency: '412ms', avgUpstream: '396ms', avgAttempts: '1.02', failoverRate: '1.2%' },
      { key: 'anthropic', provider: 'Anthropic', requests: '244', errors: '3', standard: '$1.01', billed: '$1.23', cost: '$1.23', successRate: '98.8%', avgLatency: '488ms', avgUpstream: '465ms', avgAttempts: '1.01', failoverRate: '0.8%' },
      { key: 'deepseek', provider: 'DeepSeek', requests: '167', errors: '3', standard: '$0.34', billed: '$0.41', cost: '$0.41', successRate: '98.2%', avgLatency: '286ms', avgUpstream: '271ms', avgAttempts: '1.04', failoverRate: '2.4%' }
    ],
    compare: [
      { key: 'openai~o4-mini@openai', model: 'o4-mini', provider: 'OpenAI', requests: '539', standard: '$2.12', billed: '$2.56', cost: '$2.56', successRate: '98.7%', avgLatency: '402ms', avgUpstream: '388ms', avgAttempts: '1.01', failoverRate: '0.9%' },
      { key: 'openai~gpt-4o@openai', model: 'gpt-4o', provider: 'OpenAI', requests: '334', standard: '$1.62', billed: '$1.95', cost: '$1.95', successRate: '98.5%', avgLatency: '428ms', avgUpstream: '410ms', avgAttempts: '1.03', failoverRate: '1.7%' },
      { key: 'anthropic~claude-sonnet-4@anthropic', model: 'Claude Sonnet 4', provider: 'Anthropic', requests: '244', standard: '$1.01', billed: '$1.23', cost: '$1.23', successRate: '98.8%', avgLatency: '488ms', avgUpstream: '465ms', avgAttempts: '1.01', failoverRate: '0.8%' },
      { key: 'deepseek~deepseek-r1@deepseek', model: 'DeepSeek R1', provider: 'DeepSeek', requests: '167', standard: '$0.34', billed: '$0.41', cost: '$0.41', successRate: '98.2%', avgLatency: '286ms', avgUpstream: '271ms', avgAttempts: '1.04', failoverRate: '2.4%' }
    ],
    errors: [
      { id: 'req-3d8a9c07', time: '12-28 09:35:41 UTC', target: 'o4-mini / OpenAI', error: 'UPSTREAM_502' },
      { id: 'req-8d9e0f1a', time: '12-27 10:05:31 UTC', target: 'DeepSeek V3 / DeepSeek', error: 'CLIENT_DISABLED' }
    ]
  }
}
