import type { RouteTemplateListVo, RouteTemplateVo } from '../domain/vo/route.vo.js'

const TEMPLATES: RouteTemplateVo[] = [
  {
    id: 'general-chat',
    name: '通用对话',
    description: '单模型处理通用问答，配置简洁，开箱即用。',
    badge: '推荐',
    strategy: 'quota_first',
    strategyLabel: '额度优先',
    defaultName: '通用对话路由',
    defaultAlias: 'general-chat-new',
    remark: '适合通用问答与日常对话场景。',
    memberModelCodes: [],
    exposeMembers: false,
    tags: ['general']
  },
  {
    id: 'resilient-pool',
    name: '多模型容灾',
    description: '多成员按顺序自动切换，主模型不可用时无缝降级。',
    badge: '高可用',
    strategy: 'sequential',
    strategyLabel: '按顺序',
    defaultName: '多模型容灾路由',
    defaultAlias: 'resilient-chat',
    remark: '多模型顺序兜底，遇到失败或限流自动切换到下一个成员。',
    memberModelCodes: [],
    exposeMembers: false,
    tags: ['resilient', 'pool']
  },
  {
    id: 'cost-first',
    name: '成本优先',
    description: '优先选择成本最低的模型，适合批量与成本敏感场景。',
    badge: '省钱',
    strategy: 'cheapest_first',
    strategyLabel: '最便宜优先',
    defaultName: '成本优先路由',
    defaultAlias: 'cost-first-chat',
    remark: '优先路由到单价更低的模型，控制整体调用成本。',
    memberModelCodes: [],
    exposeMembers: false,
    tags: ['cost']
  },
  {
    id: 'coding-assistant',
    name: '代码助手',
    description: '针对代码生成与审查优化，按意图把编程问题交给长上下文模型。',
    badge: '开发',
    strategy: 'quota_first',
    strategyLabel: '额度优先',
    defaultName: '代码助手路由',
    defaultAlias: 'coding-assistant',
    remark: '代码生成、调试、审查场景，优先使用长上下文模型。',
    memberModelCodes: [],
    exposeMembers: true,
    tags: ['coding'],
    rules: [
      {
        conditions: [{ type: 'intent', value: '代码、编程、调试、代码审查' }],
        targetModelCodes: []
      }
    ],
    intentModelCodes: []
  },
  {
    id: 'multimodal-vision',
    name: '多模态识别',
    description: '带图片的请求自动交给多模态模型，图像信息附带缩略图传递。',
    badge: '视觉',
    strategy: 'speed_first',
    strategyLabel: '速度优先',
    defaultName: '多模态识别路由',
    defaultAlias: 'multimodal-vision',
    remark: '支持图片输入，带图片的请求自动路由到多模态模型。',
    memberModelCodes: [],
    exposeMembers: false,
    tags: ['vision', 'multimodal'],
    imageMode: '附一张小图',
    rules: [
      {
        conditions: [{ type: 'has_image', value: '是' }],
        targetModelCodes: []
      }
    ],
    intentModelCodes: []
  },
  {
    id: 'fast-chat',
    name: '低延迟问答',
    description: '优先选择近期响应最快的成员，适合实时对话与交互场景。',
    badge: '低延迟',
    strategy: 'speed_first',
    strategyLabel: '速度优先',
    defaultName: '低延迟问答路由',
    defaultAlias: 'fast-chat',
    remark: '优先使用响应速度最快的成员，降低首字延迟。',
    memberModelCodes: [],
    exposeMembers: false,
    tags: ['fast']
  }
]

/** Static route creation templates (no database table needed). */
export class RouteTemplateService {
  list(): RouteTemplateListVo {
    return { items: TEMPLATES.map((item) => ({ ...item, memberModelCodes: [...item.memberModelCodes] })) }
  }
}
