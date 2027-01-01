export const ROUTE_TYPE_LABELS: Record<string, string> = {
  single: '单模型',
  pool: '多模型池',
  conditional: '条件路由'
}

export const ROUTE_STRATEGY_LABELS: Record<string, string> = {
  FIXED: '固定',
  WEIGHTED: '按权重',
  ROUND_ROBIN: '轮流',
  PRIORITY: '按顺序',
  HASH: '哈希',
  RANDOM: '随机',
  quota_first: '额度优先',
  sequential: '按顺序',
  use_then_switch: '用完再换',
  use_until_expire: '到期前逐个用完',
  round_robin: '轮流',
  least_used: '用量少的优先',
  expire_first: '到期前用完',
  free_first: '免费优先',
  speed_first: '速度优先',
  cheapest_first: '最便宜优先',
  free_expire_first: '免费额度先到期先用',
  free_then_cheapest: '先免费，再最便宜',
  small_context_first: '小上下文优先',
  weighted: '按权重',
  manual: '手动'
}

export const ROUTE_STATUS_LABELS: Record<string, string> = {
  enabled: '启用',
  disabled: '停用',
  draft: '草稿'
}

export const RULE_CONDITION_LABELS: Record<string, string> = {
  intent: '意图是',
  message_content: '消息内容',
  system_prompt: '系统提示词内容',
  last_user_message: '最后一条用户消息',
  conversation_length: '对话长度',
  has_image: '带图片',
  reasoning_effort: '推理强度',
  compressed_context: '压缩上下文时',
  agent: 'Agent',
  subagent: '子代理',
  rejected: '被拒答过',
  project_folder: '项目文件夹',
  not_in_folder: '不在文件夹',
  time_slot: '时段'
}
