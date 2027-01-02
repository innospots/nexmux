# Nexmux 功能补充与增强设计说明

| 项 | 内容 |
|---|---|
| 状态 | 设计补充说明（后续阶段功能设计基线，不改变第一阶段已交付实现） |
| 日期 | 2026-12-28 |
| 关联文档 | [重构方案设计（第一阶段）](./refactor-design.md)、[第一阶段实施计划](./superpowers/plans/2026-12-28-nexmux-phase1.md) |
| 参考调研 | Magpie 文档：快速上手、路由与故障切换、配额、用量与成本、意图路由、插件开发（Provider / Middleware / Hooks / Strategies / onUsage）、Remote、Privacy Masking、Library / MCP Router 等（见附录） |
| 适用范围 | 第二阶段及之后的功能设计；其中“页面与 mock 契约调整”可提前回灌到当前 mock 阶段 |

> 本文回答四个问题：  
> 1. Magpie 的产品功能与插件架构中，哪些值得 Nexmux 吸收，哪些必须明确不做；  
> 2. Nexmux 作为**服务端**模型网关与 Model Console，菜单与功能如何围绕「供应商提供模型 → 路由 → 网关 → 监控 → 计费 → 客户端接入」收敛；  
> 3. 如何在**不引入 Agent**、坚持「小而轻」的前提下，把监控与计费做全面；  
> 4. 如何参考 Magpie 的插件扩展点，但完全基于当前仓库的 **Comlino（extension / Cordis component / contribution）+ Pactor Module** 体系实现插件机制。

---

## 1. Magpie 功能调研结论与取舍

### 1.1 Magpie 的核心形态

Magpie 是一个本地桌面应用：为本机上的各类 Agent（Claude Code、Codex、OpenCode、Gemini CLI 等）统一选择模型，并改写各 Agent 自己的配置文件；其背后在 `127.0.0.1:3425` 运行一个小型本地网关。

从产品功能文档可归纳出其能力面：

| 能力域 | Magpie 的具体能力 |
|---|---|
| 供应商与模型 | 供应商（订阅登录、厂商 API Key、本机 Ollama/LM Studio、自定义兼容 URL）；模型是供应商的成员，按 `provider/model` 命名；厂商默认模型目录、模型能力/上下文/定价/推理强度；账号级模型列表；一个模型可用 `Listed as / Same as` 改名聚合 |
| 多账号与配额 | 同一供应商下多账号/多 Key、账号级路由（Quota first、In order、Until used up、In turn、Least used first、Use before expiry、By weight、Speed first 等）；账号配额窗口（5 小时/周/月/积分/余额）、重置时间、历史 45 天、阈值告警、配额 API、余额与积分扣减卡片操作 |
| 路由组（Routing groups） | 将多个供应商/账号下的同一模型或多模型合成一个 `group/<id>` 供 Agent 选择；组级路由策略（含 Cheapest first、Small context first、Free quota by expiry、Free/cheapest 等）；Stays 粘性会话（Auto / Session / Within a turn / Off / Strict）；Rules（token 长度、图片、reasoning、Agent、Intent、compaction、时间、目录、pause）；语义 Intent 路由（小模型分类器 + 缓存 + 超时降级）；组中组（最多 8 层，无环） |
| 网关 | 同时说 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages、Google Gemini；请求/响应双向协议翻译，支持流式、工具调用、reasoning 保留；`/v1/models` 模型目录；PM 透传（厂商原样请求）；多协议错误透传；上游失败在首字节前自动 failover；上游 429/配额/故障冷却；Key / 模型 / 账号限制 |
| 监控与用量 | 每次请求记录 Agent、请求模型与实际模型、账号、tokens、缓存命中、估算成本、耗时、状态；Usage 页面按 Agent/模型/账号聚合（Today/7d/30d/All）；请求列表、CSV 导出、Session 成本；Context 分析（提示词构成/评分）；Routing 实时决策轨迹；价格来源优先级（自定义 > 厂商目录 > models.dev）与未定价单独标识；配额窗口总览与历史 |
| 插件体系 | npm/git/目录插件；OpenCode 插件兼容（Provider：`config`、`auth`、`provider.models`、`auth.usage/refresh/checkin/action`、`chat.headers`）；专用宿主协议；网关中间件（`onRequest/onAccount/onProvider/onEvent/onResponse`）；异步请求钩子（`onRequest/onResponse/onSignIn`）；网关策略与 `onUsage`；Agent 插件；页面/面板（沙箱 iframe + bridge）；工具（MCP）；pi 扩展包兼容 |
| 客户端侧能力 | 改写 Agent 配置；Agent 发现/连接；多机 Remote magpie；Docker 共享；Library（Instructions / MCP / Skills / Subagents / Hooks / RTK / billion-context）；MCP Router；隐私脱敏（本地替换/还原占位符）；分享/同步/备份 |

### 1.2 哪些吸收、哪些改造、哪些不做

Nexmux 的定位是**服务端模型网关 + Model Console**：面向多个业务客户端提供统一模型入口、路由、监控与计费能力，而不是桌面端 Agent 配置器。

| Magpie 能力 | Nexmux 取舍 | 说明 |
|---|---|---|
| 供应商先接入、模型归供应商提供 | **吸收并强化** | Provider 成为模型唯一的归属入口；取消独立的一级“模型资产/模型”菜单，模型目录、上游映射、能力、定价在供应商内维护 |
| 多协议网关与协议翻译 | **吸收并强化** | 作为核心竞争力：OpenAI Chat / Responses、Anthropic Messages，可扩展 Gemini；保留流式、tool calls、reasoning；提供 `/v1/models` |
| 账号/Key 级路由与路由组 | **改造吸收** | 服务端场景抽象为「Provider 凭证路由 + Route 路由策略」：Route 对外暴露逻辑模型/Alias，候选可跨供应商/模型/凭证；保留健康探测、冷却、粘性会话、失败转移、权重/优先级/成本/延迟/上下文适配 |
| 配额窗口、配额历史与告警 | **改造吸收** | 服务端重点转为：客户端配额/限流/预算、路由/供应商成本预算、上游凭证配额（由 Provider 插件可选上报）；保留窗口、重置时间、历史、阈值告警 |
| 用量/成本统计与有效价格 | **吸收并深化** | 重点建设：请求级用量、成本/计费/毛利拆分、价格版本与生效时间、分档定价、缓存 token、未定价识别、账单/导出 |
| 实时路由决策轨迹与请求日志 | **吸收并深化** | 纳入监控体系：请求日志、失败转移链、TTFT、上游耗时、状态码、异常分类、Trace/指标 |
| 插件体系（Provider / Middleware / Hooks / Strategies / onUsage） | **改造吸收** | 完全改用 Comlino extension + Cordis component + Pactor module；不兼容 OpenCode / pi 插件，不使用 Bun/moejs 宿主，不新增第二套插件运行时 |
| Agent 管理、Agent 配置改写 | **不做** | Nexmux 不接入、不管理任何 Agent（Codex/Claude Code/OpenCode 等） |
| 意图路由中的模型分类器 | **首版不做，保留扩展点** | 避免额外模型调用、复杂性与隐私外发；路由规则先做确定性条件；后续可由插件以 `routing-strategy` / 前置 Hook 提供 |
| Library / MCP Router / Tools / Skills / Subagents / Hooks / RTK / billion-context | **不做** | 属于 Agent 侧能力，与模型网关定位无关 |
| 隐私脱敏（Masking） | **不做内置，允许插件实现** | 可作为 Gateway Middleware 插件能力；核心只提供 Hook 契约与审计 |
| Remote magpie / 多机代理同步 | **不做** | Nexmux 本身就是集中部署的服务端网关，无需“桌面端互联”；只需标准服务端部署/多实例能力 |
| 页面/面板自定义 HTML（iframe sandbox） | **不照搬** | 扩展 UI 统一走 Pactor Module 页面/组件；插件中心展示 manifest 状态与诊断；首版不做第三方插件覆盖内置页面 |
| 签到、订阅 OAuth 登录 UI、菜单栏/Tray/TUI | **不做** | 面向个人桌面；服务端只保留 API Key/自定义凭证与可选插件适配能力 |

### 1.3 核心差异与设计红线

1. **服务端优先**：Nexmux 对外是网关服务（`/v1/**`），管理端是 Console（`/api/d/**` + Pactor 页面）；没有 Agent 菜单、Agent 配置、本地会话。
2. **模型由供应商提供**：模型不是独立的顶级资产域，不再需要独立“模型管理”一级菜单；删除/弱化独立模型页面，将模型作为 Provider 内部的“上游模型目录”。
3. **路由是中心**：客户端只看到 Route（逻辑模型名/Alias）；路由负责把请求映射到供应商模型/凭证并处理失败、成本、延迟与粘性。
4. **监控与计费是重点**：每一个进入网关的请求都必须有可追溯的请求日志、用量、定价快照、成本/计费结果与路由决策记录；无代价、无定价的请求必须显式标注，不能默认为 0。
5. **小而轻**：单进程可运行，配置发布走不可变内存快照；核心链路同步耗时可控；监控/计费旁路异步且队列有界；不做支付、财务开票、复杂结算工作流。
6. **插件基于现有框架**：插件 = Comlino 扩展（`extension.yaml` + `package.json` 四文件契约）+ Cordis Component + Contribution + 可选 Pactor Module；不引入 Magpie 的 Bun 插件宿主、OpenCode 兼容层或第二套安装器。

---

## 2. 产品定位与功能架构

### 2.1 一句话定位

**Nexmux 是模型供应商聚合、统一协议网关、可编排路由、客户端接入治理、全链路监控与计费的一体化服务端控制台。**

核心闭环：

```text
Provider（供应商 + 凭证 + 上游模型）
   ↓ 模型目录 / 能力 / 定价
Route（对外逻辑模型 Alias + 候选 + 策略 + 规则 + 版本）
   ↓ 配置发布 → 不可变路由快照
Gateway /v1/**（鉴权、限流、配额、协议适配、选路、失败转移、流式翻译）
   ↓ 每个请求产出 UsageRecord + RouteTrace + Log
Client（AppKey / 路由授权 / 配额 / 限流 / 预算 / 接入模板）
   ↓
Monitor（实时指标 / 请求日志 / 可用性 / 路由追踪 / 告警）
Billing（用量汇总 / 价格快照 / 成本 / 计费 / 预算 / 账单导出）
   ↑
Plugins（Provider Adapter / Routing Strategy / Gateway Middleware / Billing Rule / Observer / Notifier）
```

### 2.2 设计原则（小而轻）

- **少菜单、强主线**：导航只保留 `概览 / 模型接入 / 模型路由 / 访问治理 / 网关 / 运行监控 / 用量与计费 / 系统管理`。
- **数据在供应商、策略在路由、结果在监控计费**：避免同一概念多处维护。
- **流式零缓冲**：SSE 逐块转换透传，不整包聚合；观测与计费异步旁路，不阻塞响应。
- **快照读热路径**：网关热路径只读内存快照（路由、凭证索引、限流/配额计数器、价格表），不逐请求扫描配置。
- **默认轻存储**：完整保留请求日志/计费明细；大字段（Prompt/Response）按策略/采样/保留天数存储，默认元数据模式；指标聚合按小时/天滚动。
- **无 Agent 负担**：不做模型选择器、不写客户端配置、不做 Agent 会话与工具。

---

## 3. 信息架构与菜单调整

### 3.1 目标菜单结构

```text
概览
└── 仪表盘                       # 核心指标 + 实时趋势 + 路由/成本概览

模型接入
└── 供应商                       # 列表 / 新增 / 详情 / 编辑
    ├── 概览与连接               # Base URL、协议、凭证、健康、限流/超时
    ├── 上游模型                 # 供应商模型目录（同步/启停/能力/定价/映射）
    ├── 凭证与账号               # 多 API Key / 凭证优先级、权重、健康、冷却
    └── 关联路由与用量           # 该供应商被哪些路由引用、成本/用量摘要

模型路由
└── 路由                         # 逻辑模型/Alias 列表 / 新建 / 详情 / 编辑
    ├── 基本信息与入口           # 对外模型名、协议入口、请求路径
    ├── 候选与策略               # 候选模型、权重/优先级、路由策略、粘性
    ├── 规则                     # 长度/模态/推理强度/时间/Header 等条件规则
    ├── 版本与发布               # 草稿 / 发布 / 版本列表 / 回滚
    └── 模拟调用与决策           # 模拟命中、选路解释、最近决策轨迹

访问治理
├── 客户端                       # 网关访问身份 + AppKey + 授权路由 + 配额/限流/预算
│   ├── 概览与接入               # 接入地址、协议、示例代码、状态、最近调用
│   ├── 路由授权
│   ├── 配额与限流
│   └── 预算与用量
└── 客户端模板                   # 预置授权/配额/限流/有效期策略模板

网关
├── 接入与状态                   # 监听地址、/v1 端点、协议矩阵、快照版本、健康状态
└── 调试台                       # 客户端调试、模型调试（真实调用走 /v1 链路）

运行监控
├── 实时监控                     # RPM/TPM、成功率、错误率、延迟 P50/P95/P99、TTFT、活跃客户端/路由
├── 请求日志                     # 请求列表 / 详情（决策链、耗时、用量、计费、错误）
├── 可用性                       # 供应商/供应商模型/路由可用性、错误样本
└── 告警                         # 告警规则、触发记录、确认/静默（Webhook/通知插件）

用量与计费
├── 用量分析                     # 按模型/供应商/路由/客户端聚合（用量、Token、缓存命中）
├── 成本与账单                   # 成本明细、客户账单/对账、定价快照、CSV 导出
├── 定价管理                     # 模型单价/分档/时段倍率/计费倍率/币种/生效版本
└── 预算与额度                   # 客户端配额、路由/供应商预算、阈值告警、配额窗口历史

系统管理
├── 服务设置
├── 审计
└── 插件                         # 已安装扩展/插件状态、能力清单、配置与诊断
```

> 说明：页面路由路径（Console URL）沿用第一阶段 `/console/*` 前缀；“网关”为新增的轻量入口说明页，“调试台”归入网关运行域。

### 3.2 菜单与页面调整明细

| 现有第一阶段页面 | 调整 | 目标归属/说明 |
|---|---|---|
| `model-list / model-create / model-detail / model-edit` | **移出一级菜单** | 模型由供应商提供：模型目录并入 `provider-detail` 的“上游模型”页签；原 `/console/models` 可保留重定向或只读全局搜索（不作为导航入口） |
| `provider-*` | **保留并增强** | 增加上游模型、凭证/账号、健康检查、模型同步、定价、关联路由、用量摘要 |
| `route-*` | **保留并增强** | 增强候选/策略/规则/版本回滚/模拟调用与决策轨迹；接入真实路由引擎与网关快照 |
| `client-*` / `client-template-*` | **保留并增强** | 保留客户端/模板 CRUD、授权、配额、限流、AppKey 轮换、模板创建客户端；增加接入指引、预算、IP/模型限制（可选） |
| `dashboard` | **保留并增强** | 面向网关运行态：实时 RPM/TPM、成功率、延迟、路由命中、成本趋势；时间范围默认近 24h/7d |
| `call-log-list / call-log-detail` | **保留并增强** | 作为监控核心：失败转移链、上游耗时、TTFT、协议翻译、计费快照、错误分类 |
| `model-usage / provider-usage / client-usage / provider-availability` | **保留并重组** | 归入「用量与计费」—用量分析 + 「运行监控」—可用性；补齐路由维度与时间对比 |
| `cost-list / cost-detail` | **保留并增强** | 增加客户账单视图、预算/毛利、定价版本、导出与对账 |
| `debug/client-debug / model-debug` | **保留并增强** | 归入「网关」；调试调用走统一 `/v1` 管线并记录 `source=DEBUG` |
| `service-settings / audit-*` | **保留** | 设置增加计费/监控/网关默认值；审计补充配置发布、预算/价格变更、插件启停 |
| 新增：网关接入页 | **新增** | `/console/gateway`：显示网关地址、协议端点（Chat/Responses/Messages/Models）、当前快照 revision、协议翻译矩阵、接入片段 |
| 新增：定价管理 | **新增** | 价格版本、分档/时段倍率、计费倍率、币种、未定价模型提示 |
| 新增：预算与额度 | **新增** | 客户端配额、路由/供应商预算、阈值、窗口历史、重置 |
| 新增：告警 | **新增** | 告警规则列表、事件列表、确认/静默 |
| 新增：插件中心 | **新增** | 已安装扩展/插件列表、能力/钩子清单、诊断指标、配置摘要 |

---

## 4. 核心功能补充设计

### 4.1 供应商与上游模型（模型由供应商提供）

#### 4.1.1 设计结论

- 取消“模型资产 / 模型”独立一级菜单，也不再提供独立的模型新建/编辑页面。
- **供应商是模型的唯一归属与生命周期入口**：供应商同步/登记上游模型，配置模型能力、上下文、定价与启停；路由直接引用供应商的模型。
- 同一模型可由多个供应商提供（例如 `openai/gpt-4.1` 与 `azure/gpt-4.1`）；路由候选通过 `provider + model` 引用，解决 Magpie“一个逻辑模型跨多个供应商”的需求。

#### 4.1.2 Provider 模型目录

Provider 详情增加“上游模型”页签：

- 同步模型：
  - 自动方式：通过 Provider Adapter 调上游 `/models` 或厂商目录 API 同步；
  - 手动方式：登记上游模型 ID（兼容私有/自定义端点）；
  - 同步结果：新增 / 变更 / 标记下线 / 本地已停用，不自动删除被路由引用的模型；
  - 失败保留上次目录并显示同步失败原因（借鉴 Magpie provider.models fallback 语义）。
- 模型字段：`upstreamModelId`、`displayName`、`modalities`（input/output）、`contextWindow`、`maxOutputTokens`、`capabilities`（reasoning/tool/vision/embedding…）、`reasoningLevels`、`pricing`、`timeMultipliers`、`status`、`source`、`lastSyncedAt`。
- 模型状态：`enabled / disabled / deprecated`；被路由引用的模型禁用前展示引用影响并阻断/警告。
- 上游映射/别名：支持在一个供应商内将上游真实模型 ID 映射为展示名称（类似 Magpie `Listed as / Same as`），但保留原始 ID 用于上游请求。
- 路由与模拟：在供应商详情内展示引用该模型的路由列表，可直接跳转或复制引用。

#### 4.1.3 供应商凭证（多 Key/多账号，轻量）

- 每个 Provider 支持 1..N 个 `ProviderCredential`（名称、类型、密钥/凭证引用、启用状态、权重、超时/代理覆盖、状态）。
- 凭证路由策略（Provider 级）：`priority`（顺序）、`weighted`、`round_robin`、`least_used`、`fastest`（最近 TTFT/吞吐，复用监控指标）；支持冷却/恢复时间。
- 凭证密钥不落日志、不明文回显；可由后续 Vault/Comlino secrets 能力托管；配置快照只持有内存解密结果。
- 不内置个人订阅 OAuth UI；需要时由 Provider Adapter 插件提供登录/续期/用量探针扩展点（见第 5 节）。

### 4.2 路由体系优化（重点）

借鉴 Magpie 的 Routing Groups + Stays + Rules + 多策略思想，但收敛为适合服务端控制台的模型：**Route（逻辑模型/别名）+ 候选集 + 策略 + 规则 + 版本发布**。

#### 4.2.1 Route 模型

- **对外入口**：客户端请求 `model` 字段使用 Route 的 `alias`（也支持可选的 `provider/model` 直接访问，按 Client 授权与系统开关控制）。
- **入口协议**：每个 Route 可绑定一个或多个入口协议（Chat Completions / Responses / Messages），入口路径/协议决定响应格式；上游协议由候选供应商模型能力决定，由网关做协议翻译。
- **候选（RouteCandidate）**：`providerCode + providerModelId + weight + priority + enabled + costRate/billingRate 覆盖（可选）`；候选可指向同一或不同供应商；可选嵌套引用其他 Route（组中组），需限制深度（≤4 层较 Magpie 的 8 层更轻）并检测环。
- **策略（Strategy）**：
  - 保留现有：`FIXED/priority`、`WEIGHTED`、`ROUND_ROBIN`；
  - 吸收 Magpie 且服务端可实现：`LEAST_USED`（基于近期用量/配额）、`FASTEST`（近期 TTFT + 生成速度）、`CHEAPEST`（按当次价格计算最低成本）、`FIT_CONTEXT`（请求估算 token 适配的最小上下文窗口候选）、`QUOTA_FIRST`（上游凭证/模型剩余额度优先，数据由 Provider 插件可选提供）；
  - 所有策略都支持兜底顺序与失败转移；候选不可用（disabled/冷却/未授权/超上下文）先过滤再排序。
- **粘性会话（Stays）**：
  - `AUTO`（默认）：同一会话在候选健康且无明显成本/配额变化时保持；
  - `SESSION`：按会话键粘性（从 Client/请求头 `x-session-id`/`user` 等提取，由系统设置定义）；
  - `TURN`：同一轮工具调用保持，新用户消息重新选路（通过请求消息结构识别，不依赖 Agent）；
  - `OFF`：每次重新选路；
  - `STRICT`：不切换，失败直接返回错误。
- **请求规则（RouteRule，按顺序首个命中生效）**：
  - 条件（AND 组合）：估算输入 token 阈值、是否含图片/音频、是否流式、请求 reasoning 档位/effort、请求路径/协议、Header/元数据匹配、时间窗口（高峰/低峰或工作日/周末）、客户端标签/等级（可选）；
  - 动作：将指定候选/子 Route 提升为第一优先（失败仍按原顺序兜底）、限制候选子集、调整 reasoning effort（映射到上游支持档位）、设置 `pause`（时段内排除某候选/模型）；
  - 首版**不做**基于大模型分类器的 Intent 路由、不做文件夹/Agent 条件（无 Agent 概念）；未来可作为插件策略扩展。
- **健康、冷却与失败转移**：
  - 上游失败分类：网络/连接超时、首 token 超时、429 限流、5xx、认证 401/403、内容策略拒绝、客户端错误 4xx；
  - 首字节前失败可自动转移下一候选（受重试/超时预算控制）；已开始输出流后不自动重试（避免拼接污染）；
  - 候选/凭证级冷却（`Retry-After`、指数退避、最大冷却时间），冷却状态参与选路；
  - 每个 Route 的可用性以探测与真实请求滑动窗口评估。
- **版本与发布**：
  - 路由配置有草稿与已发布版本；发布生成不可变 `RouteVersion` + 递增 `configRevision`；
  - 回滚 = 以历史版本内容生成新版本（不篡改历史）；
  - 网关只读已发布快照；
  - 页面“模拟调用”输入示例请求（模型、消息、图片/stream 标志等），输出选中候选、规则命中、策略排序、预计成本，不产生真实上游调用（可选真实调试走调试台）。

#### 4.2.2 路由决策追踪（RouteTrace）

每个网关请求生成可解释决策记录（用于调试、审计、日志详情）：

```text
requestId / route alias / 入口协议
1. 规则匹配：rule#2 matched (tokens ≥ 32k) → 提升 candidate B 优先
2. 候选过滤：排除 disabled / 冷却中 / 超上下文 / 无授权
3. 策略排序：strategy=WEIGHTED → [A(60), B(40)]
4. 实际尝试：
   - attempt 1: provider=openai credential=key#1 model=o4-mini → 429 (retry-after 20s) → 冷却
   - attempt 2: provider=deepseek credential=key#2 model=deepseek-r1 → 200 首 token 180ms
5. 结果：servedBy=deepseek/deepseek-r1, sticky=saved(session=...)
```

- 决策轨迹保存摘要与各次 attempt 元数据（不保存请求正文，除非开启全文留存策略）。
- 监控“请求日志详情”展示同款视图；路由详情页展示最近决策。

### 4.3 网关建设（重点）

#### 4.3.1 协议入口矩阵

| 入口 | 方法/路径 | 说明 |
|---|---|---|
| OpenAI Chat Completions | `POST /v1/chat/completions` | 基础入口，支持流式 SSE、tools、reasoning 字段保留 |
| OpenAI Responses | `POST /v1/responses` | 兼容 Responses 形态，支持流式事件转换 |
| Anthropic Messages | `POST /v1/messages` | 兼容 `x-api-key` / `anthropic-version`，支持流式事件与工具调用 |
| OpenAI Embeddings | `POST /v1/embeddings` | 向量模型路由与计费（按 input token） |
| Gemini（可选） | `POST /v1beta/models/{model}:generateContent` 等 | 通过协议适配/插件扩展，不做首批必需 |
| 模型目录 | `GET /v1/models` | 返回该 Client 可用 Route（及可选直连 provider/model）；携带上下文/能力/价格元数据（OpenAI 兼容字段 + 扩展字段） |
| 健康/就绪 | `GET /health` / `GET /ready` | 存活与就绪探针 |

> 图片/语音/视频生成可作为可插拔协议与计费单元在后续插件中扩展；首版聚焦文本/多模态对话、Responses、Messages 与 Embeddings。

**协议翻译要求**：
- 客户端协议 → 内部规范 IR（消息、内容块、工具定义、工具调用、工具结果、推理内容、参数）→ 上游协议；响应按原路逆向翻译；
- 流式事件逐块翻译，保持内容增量、工具调用增量、推理/思考增量顺序；不可翻译字段按“安全降级并记录告警”处理；
- 工具调用与 reasoning 保持不丢失（借鉴 Magpie 核心卖点）；
- 上游错误转换为入口协议的错误形态与 HTTP 状态码；保留 `Retry-After`；
- 支持 `passthrough`（直通）模式：同协议响应无需转换时零拷贝转发，减少延迟与破坏。

#### 4.3.2 请求管线（固定顺序）

```text
请求进入
 1. requestId / traceId / access log 上下文
 2. 协议入口解析（大小限制、超时）
 3. Client 鉴权（AppKey：Bearer / x-api-key；校验 enabled/expiry/撤销）
 4. 模型解析（Route alias 或允许的 provider/model）
 5. 访问治理：Client→Route 授权、模型权限、IP 白名单（可选）
 6. 限流（RPM/TPM/并发）+ 配额/预算预检（硬限制拦截）
 7. 规则与策略选路（读取不可变路由快照）
 8. 协议转换 / 请求变换（插件 onRequest / middleware 可拒绝或修改）
 9. 上游凭证选择 → 调用上游（连接/首包/总超时；stream 逐块转发）
10. 流式/非流式响应翻译 → 客户端
11. 用量提取 → 计费计算（价格快照）→ 返回客户端
12. 异步旁路：请求日志、计费记录、指标聚合、路由决策、审计/通知
```

**关键保障**：
- **单一端口**同源提供页面、管理 API、`/v1/**` 网关与静态资源（第一阶段单进程；后续可将 `nm-runtime` 拆独立 `standalone` 壳，业务包不改）。
- **配置快照**：发布路由/凭证/定价/限流配置后构造不可变快照；热路径无数据库查询；快照切换原子性，失败不替换旧快照。
- **超时/重试**：连接超时、首 token 超时、总超时、单次重试上限、重试预算（避免长尾）；仅在未向客户端输出前重试/转移；支持 `AbortSignal` 客户端断开取消并记录 `cancelled`。
- **限额**：Client 级和 Route/Provider 级限流可组合；并发计数与令牌桶/滑动窗口；分布式部署时由共享存储实现（后续阶段）。
- **错误语义**：统一错误码映射到各协议错误体；对外不泄漏上游密钥、内部堆栈与完整上游请求；错误类型用于监控分类（`auth`、`rate_limit`、`upstream_5xx`、`timeout`、`content_policy`、`invalid_request`、`quota_exceeded`、`route_unavailable` 等）。

### 4.4 监控建设（重点）

监控拆成三个互补层次：**指标（Metrics）**、**请求日志/Trace**、**路由决策与告警**。所有监控数据维度统一可钻取：时间、时间粒度、Client、Route、请求模型、实际模型、Provider、Provider 凭证、协议、状态/错误类型。

#### 4.4.1 指标（Metrics）

| 类别 | 指标 |
|---|---|
| 流量 | 请求数、RPM、TPM（输入/输出/total tokens）、活跃客户端数、活跃路由数、流式/非流式占比 |
| 可靠性 | 成功率、错误率、按错误类型分布（401/403/429/5xx/超时/内容拒绝/客户端取消）、失败转移次数/率、平均尝试次数、可用性 |
| 性能 | 端到端延迟 P50/P95/P99、TTFT P50/P95/P99、上游耗时、首字节等待、Token 生成速率（TPS）、响应字节/耗时 |
| 用量 | 输入/输出/缓存读/缓存写 token、各模型/供应商/路由/客户端用量占比、高消耗排名 |
| 成本 | 成本、计费、毛利、单位请求成本、未定价请求数与占比 |
| 配置/运行态 | 快照 revision/发布时间、各 Route/Provider 健康与冷却中概率、限流拦截数、配额拒绝数 |

- 仪表盘：核心指标卡 + 趋势图（时间范围/粒度可切换）+ 模型/供应商/路由/客户端 Top N + 实时 RPM/TPM（近 60s 窗口）。
- 按 `route` 维度成为一等公民（现有 `model/provider/client` 用量页补充路由维度）。
- 支持按语言/隐私要求关闭正文，仅保留元数据。

#### 4.4.2 请求日志与详情

请求日志（Call Log）字段强化：

- 标识：`requestId`、`traceId`、`requestedAt`、入口协议/路径、客户端（id/code/name）、AppKey id、来源 IP、User-Agent；
- 路由：Route alias/id、规则命中、策略、粘性会话键、最终选中的 Provider/凭证/上游模型、尝试列表（每次失败分类、状态码、耗时、是否重试）；
- 性能：总耗时、TTFT、上游耗时、排队/限流耗时；
- 用量：输入/输出/缓存读/缓存写 tokens、总 tokens、单位、来源（上游 usage 返回 vs 本地估算）；
- 计费：成本（provider cost）、对客户计费（billed）、毛利、币种、价格版本/快照（分档、时段倍率、倍率）、是否未定价；
- 状态与错误：归一化错误码/类型/消息摘要、HTTP/上游状态、取消原因；
- 内容策略（可选）：`full` 保存脱敏后的请求/响应摘要，`meta` 仅元数据，`none` 不保存；按保留天数清理。

请求详情页展示：概览、路由决策轨迹、尝试链路、用量与计费明细、可选脱敏正文（仅在有权限且开启留存时）。支持按 RequestId/TraceId 检索与 CSV 导出。

#### 4.4.3 可用性与健康

- Provider / Provider 模型 / Route 三个维度的可用性：请求数、错误数、成功率、错误类型分布、平均延迟/上游延迟、失败转移率、平均尝试次数。
- 健康检查与探测：主动探活（周期可配）+ 被动健康（真实请求结果）；冷却/恢复状态展示；探测结果不写业务分析表（避免污染真实流量）。
- 错误样本列表：最近错误请求，可跳转请求详情。

#### 4.4.4 告警（轻量）

- 告警规则：监控对象（Route/Provider/Client/全局）、指标（错误率、成功率、延迟 P95、TTFT、可用性、预算/配额阈值、无请求或请求突增）、窗口（1m/5m/15m/1h）、阈值、持续时间、严重级别、通知通道（站内事件 + Webhook 插件 + 可选邮件）；
- 事件生命周期：firing / acknowledged / resolved；支持静默与恢复通知；
- 所有告警事件可审计，不因通知刷屏。

#### 4.4.5 可观测集成

- 请求日志带 `traceId`；支持从请求头透传 `traceparent` 到上游/日报，便于与外部 APM 串联。
- 插件扩展点：`MetricsExporter` / `Observer` 可导出 OTLP / Prometheus / 自有格式；运行时可暴露 `/metrics`（可选鉴权），导出频率与超时可配，导出失败不影响网关。

### 4.5 计费与额度建设（重点）

计费目标：**每一次调用都能回答“用了多少、按什么价、花了多少、收多少、为什么”**。只做用量计量与成本/计费核算，不做支付通道、复杂税务与多级代理分账。

#### 4.5.1 价格体系（Price Book）

- **价格对象**：
  - 供应商模型成本价（对上游的采购成本）与客户计费价（对客户收费标准）可分开；
  - 支持币种（USD/CNY 等，内部汇总按基准币种与汇率快照）；
  - token 维度：输入、输出、缓存读、缓存写（每百万 token 单价）；支持固定请求费、图片/音频等用量单位（后续扩展）；
  - 分档定价：按输入 token 区间（如 ≤128K、>128K）或分阶段计费；
  - 计费单位（`pricingUnit`）：`CURRENCY`（金额/1M tokens）或 `CREDIT`（积分：档位值为每 1 积分可兑换的 Token 数，仅 `SELL` 方案支持；输入/输出/缓存读写可分别设置兑换比例）；
  - 时段倍率：高峰/低谷时段价格系数（按星期/小时）；
  - 计费倍率：网关级 `billingPolicy.billingMultiplier` 加价系数/折扣（默认 1）；
  - 定价挂载层级：**成本**挂在 `nm_provider_model`（COST 方案 + `costRate`）；**售价**挂在路由成员/路由默认 SELL 方案，并可在**每个网关** `nm_client.config_json.billingPolicy` 挂载独立 SELL 方案与计费倍率（优先级：网关策略 > 路由成员 > 路由默认），支撑每个网关不同的定价与计费策略；
  - 生效时间与版本：`priceVersion` / `effectiveFrom`；已发生请求使用下单时快照，不追溯改变历史金额。
- **价格来源优先级**：
  - 成本侧固定取实际命中的供应商模型：`nm_provider_model.cost_price_book_code`（COST 方案）× `costRate`；
  - 售价侧（SELL 方案）：1) 网关 `billingPolicy.sellPriceBookCode`；2) 命中路由成员 `sellPriceBookCode`；3) 路由 `config_json.pricing.sellPriceBookCode`；再乘网关 `billingPolicy.billingMultiplier`（默认 1）；
  - 无价格/方案缺失/金额模式币种不一致 → 标记 `unpriced`（`cost_json.unpricedReason`），**不能按 0 免费计算**；报表单独显示未定价请求数与涉及模型，提示补价。
- **定价管理页**：价格方案列表（`/console/price-books`，支持金额/积分单位与版本激活）、未定价模型提示、分档/时段/倍率编辑、版本历史与生效时间；网关详情页新增「定价与计费策略」面板（`billingPolicy`）；模型详情/编辑页可配置成本方案与 `costRate`。

#### 4.5.2 单次请求计费计算

- 统一输入：usage 数据（上游返回优先，缺失时按 tokenizer 估算并标记 `estimated`）、价格快照、route/client 倍率/币种、时间戳。
- 输出与公式：
  - 成本：`standardCost = Σ(input/output/cacheRead/cacheWrite tokens ÷ 1e6 × COST 档位单价) × 时段倍率`；`cost = standardCost × costRate`；
  - 金额售价：`billed = Σ(tokens ÷ 1e6 × SELL 档位单价) × 时段倍率 × billingMultiplier`；`margin = billed - cost`；
  - 积分售价：`billed（积分）= Σ(tokens ÷ tokensPerCredit[类别]) × 时段倍率 × billingMultiplier`；`margin = null`（成本为币种、计费为积分，不做跨单位相减）；`cost_json` 记录 `billingUnit=CREDIT`、`tokensPerCredit`、各分项积分与 `billedCredits`；
  - 精度/舍入：Decimal 计算、8 位小数落库；金额展示按 `currency`，积分展示后缀“积分”；
  - 计算失败或无价格时保留 request 用量与 `unpriced` 标记（`cost_price_book_missing`/`sell_price_book_missing`/`price_calculation_failed`/`currency_mismatch`），不阻塞请求。
- 账单视图：
  - 成本明细列表/详情（保留现有页面，增加 `requestId` 关联请求日志）；
  - 客户账单/对账：按 Client + 账期聚合请求数、tokens、成本、计费、折扣、应收金额；支持按模型/路由/日期筛选与 CSV 导出；
  - 所有金额可下钻到请求级明细。

#### 4.5.3 配额、限流与预算

- **Client 级**（保留现有并增强）：
  - 配额规则：按 Token 数/请求数/成本/计费金额，类型 `lifetime`（总额度）或 `cyclic`（周期：分钟/小时/天/周/月），模式 `soft`（告警）/ `hard`（拒绝）；
  - 限流规则：RPM、TPM、并发数，作用范围全部授权路由或指定路由；
  - 预算（新增轻量视图）：按月/总预算，以及预警阈值（50%/80%/100%）；
  - 有效期与到期行为；用量查询接口返回已用/剩余/重置时间。
- **Route / Provider 级预算**（可选但建议）：
  - Route 月度成本上限与告警（防某路由烧穿成本）；
  - Provider/凭证月度成本预算与上游配额窗口（若插件可读）。
- **上游配额窗口（Provider 插件可选）**：
  - 借鉴 Magpie `auth.usage` 数据模型：`plan / windows[{name, used, limit, resetsAt, span}] / balance / error`；
  - Provider Adapter 插件可定期或按需上报；用于选路 `QUOTA_FIRST`、供应商详情展示、配额历史与告警；
  - 无插件提供时该项留空，不影响核心计费。
- **配额历史与提醒**：
  - 周期快照（变化时记录）保留近 90 天，支持窗口趋势图；
  - 阈值触发通知/站内事件（与告警统一）。
- **拒绝语义**：配额超限/预算超限或限流触发返回统一错误码与协议对应状态（如 429/402 语义映射），错误体包含可读原因与重置时间（不泄漏密钥/上游细节）。

#### 4.5.4 计费结算边界（明确不做）

- 不做在线支付、充值、发票、税务、多级代理商分账；
- 不做上游订阅购买/自动下单；上游余额仅作为可选只读配额展示；
- 首版不做复杂的“阶梯累计返利/合同价审批流”，价格版本 + 倍率 + 分档已覆盖常见对账需求。

### 4.6 客户端接入与治理（保留并增强）

客户端（Client）即网关访问身份（对应 Magpie 的 Gateway Keys，但面向服务端多租户/多业务）：

- **保留第一阶段全部能力**：客户端列表/新建/详情/编辑、启停、AppKey 轮换、有效期、标签、来源模板、路由授权、配额与限流规则、客户端模板创建与模板客户端列表。
- **增强**：
  - 客户端详情增加“接入指引”：网关 Base URL、协议端点（`/v1/chat/completions`、`/v1/responses`、`/v1/messages`、`/v1/models`）、认证方式（`Authorization: Bearer` / `x-api-key`）、curl/SDK 片段（AppKey 仅创建/轮换时展示）；
  - 预算与告警阈值（见 4.5.3）；
  - 可选 IP 白名单、最大并发/模型白名单（Route 授权已覆盖模型级，可扩展模型级细粒度）；
  - 短期/临时 Key（带 `expiresAt`，可限制模型/预算，适合 CI/沙箱）——可作为客户端扩展属性或后续轻量能力；
  - 客户端用量概览：当前周期请求/token/成本/预算进度、最近调用日志、错误 Top；
  - Client AppKey 永不明文回显/记录日志，轮换后旧 Key 立即失效策略明确。
- **模板**：预置路由授权 + 配额 + 限流 + 预算 + 有效期，供业务快速创建标准 Client。

### 4.7 调试与设置补充

- 调试台（客户端调试 / 模型调试）统一调用 `/v1` 链路，但记录 `source=DEBUG` 并在用量/监控中可区分；受服务设置中“允许调试调用 / 调试日配额”约束。
- 服务设置补充：
  - 网关：默认请求/连接/首 token 超时、最大重试/转移次数、流式开关、日志正文策略与保留天数；
  - 计费：基准币种、小数位、默认计费倍率、未定价是否允许调用（默认允许但标记）、时区；
  - 监控：指标聚合保留天数、告警通知默认通道、采样。
- 审计：配置发布/回滚、Provider/凭证变更、价格/预算/告警规则变更、插件启用/配置变更、Client Key 轮换均写审计。

---

## 5. 插件体系设计（基于 Comlino / Cordis / Pactor）

### 5.1 设计目标

- 借鉴 Magpie 的扩展点划分：**Provider（登录/模型/请求/用量）**、**网关中间件/请求钩子**、**路由策略**、**用量/计费观测钩子**、**通知/页面**；
- 但实现完全复用当前仓库的技术栈：
  - **交付与安装**：Comlino Extension（`extension.yaml` + `package.json` + `resource-catalog.yaml` + 可选 `pactor.module.json`），生命周期 `validate → pack → install → plan → apply → restart`，lock 文件记录制品摘要；
  - **运行时**：Cordis Component，`inject` / `provides` / `ctx.provide` / 清理函数，不引入 Bun/moejs/OpenCode/pi 兼容层，不引入第二套包管理器；
  - **UI 扩展**：Pactor Module 页面/组件，不提供 iframe HTML 沙箱页面机制；
  - **配置**：沿用 Comlino `extension.yaml.configuration`（JSON Schema + defaults）与 `config/extensions.admin.yaml` 中扩展 `config`（当前 Comlino 0.5.1 的 deployment loader 尚未把 desired-state `config` 注入 Cordis 组件，需在 Nexmux 插件宿主/后续框架中补齐；不改变制品格式）。

### 5.2 插件形态与装配

```text
packages/nm-plugin-<name>/            # 或独立仓库打包为 tgz 安装
├── extension.yaml                    # Comlino 扩展身份 / backend component / 可选 frontend module / configuration
├── package.json                      # 名称、导出、nexmux 插件元信息（仅在 UI/发现层使用）
├── resource-catalog.yaml             # 如插件暴露管理 API 则声明资源码
├── src/server/component.ts           # Cordis 插件入口：inject ['api', 'nexmux.plugins']（或具体服务 key）
├── src/server/...                    # 插件实现
└── src/client/... + src/pages/...    # 可选：插件自带 Pactor 管理页（模块页）
```

- `src/server/component.ts` 是标准 Cordis 插件：在 `apply(ctx)` 中通过 `ctx.get('nexmux.plugins')` 或专用服务注册扩展点，返回清理函数；卸载/停用时注销自身钩子与临时资源。
- 插件代码运行在受信任的进程内（与 Comlino 扩展相同，不是沙箱）；生产环境使用扩展签名/lock 校验。
- 插件启用/停用/升级由 Comlino 扩展生命周期管理（修改期望状态 → plan/apply → 重启）；不做在线热装。
- 插件元数据（控制台显示用）：在 `package.json` 放 `nexmux` 字段（Comlino 核心忽略）：
  ```json
  {
    "name": "nexmux-plugin-acme",
    "nexmux": {
      "displayName": { "zh-CN": "Acme 供应商适配", "en-US": "Acme Provider Adapter" },
      "kinds": ["provider-adapter", "billing-rule"],
      "providers": ["acme"],
      "icon": "https://.../icon.svg",
      "description": "..."
    }
  }
  ```
  `kinds`/`providers` 等仅用于插件中心展示与诊断，真实能力以运行时注册为准。

### 5.3 插件扩展点（Contracts 定义在 nm-core，运行时注册在 nm-runtime / 插件 registry）

| 插件类型 | 对应 Magpie 概念 | 职责与扩展点 | 运行方式与约束 |
|---|---|---|---|
| `provider-adapter` | OpenCode Provider 插件（`config`、`auth`、`provider.models`、`auth.usage/refresh`） | 声明供应商类型与默认能力；凭证校验/签名；同步上游模型目录；构造上游 HTTP 请求（自定义鉴权/地址/协议头）；连接测试；可选的配额/用量探针（`usage`）与刷新/签到（如需） | 通过 `nexmux.plugins.providerAdapters.register(type, adapter)` 注册；适配器无状态或自管理缓存，必须支持超时/取消；同步模型目录失败保留旧目录；返回值仅包含模型/凭证元数据，不暴露明文凭证 |
| `routing-strategy` | Magpie 自定义 strategies（`(pool, seats, options)` 返回顺序） | 给定请求摘要、候选池、健康/配额/价格/历史观测与自身 options，返回候选排序或过滤 | `registerStrategy(name, { order(ctx): candidates })`；纯函数优先，名额超时默认 200ms；异常/超时回退默认策略；策略结果写入 RouteTrace；同名冲突后加载者不静默覆盖内置策略（需显式命名空间 `<plugin>/<name>`） |
| `gateway-middleware` | 网关中间件 + 异步请求钩子（`onRequest/onProvider/onEvent/onResponse`） | 请求前变换/拒绝（模型别名改写、参数覆盖、词过滤、脱敏预处理）、上游尝试前修改、流式事件转换、非流式响应变换与观测 | `registerMiddleware({ name, priority, hooks: { onRequest, onUpstreamRequest, onStreamEvent, onResponse } })`；按 priority 排序；阶段见 5.4；受严格超时与 fail-open 策略约束；只能看到当前请求上下文与被允许的数据，不记录或外泄凭据 |
| `billing-rule` | 价格策略 / 计费观测（部分场景可对应 onUsage） | 定价解析、折扣/倍率规则、特殊计费单位（如按图片张数）；可注册为价格解析器或后置调整器 | `registerPricingRule({ priority, resolvePrice(ctx) })`；必须确定、快速（默认 100ms），结果在请求开始时解析并写入 `pricingSnapshot`；失败回退上一级价格或标记 `unpriced`，不影响请求但审计告警 |
| `observer` | `onUsage(row)` 用量观测、监控导出 | 请求结束后接收用量/耗时/状态/成本事件（不含正文）；导出指标到外部系统（Prometheus/OTLP/Webhook） | `registerObserver({ onUsage(row) })` 异步 fire-and-forget；有界队列，阻塞/超时丢弃并计数（`observer_dropped_total`），绝不阻塞响应；可用 `onRequestStart` 轻量前置事件 |
| `notifier` | 告警通知 | 接收告警/预算阈值事件，发送 Webhook/企业 IM/邮件等 | 异步、超时、失败重试上限；不阻塞告警主流程；敏感信息脱敏 |
| `console-page`（可选） | Magpie 窗口页面/面板 | 通过 Pactor Module 扩展 Console 页面/组件；需在应用 sitemap 注册菜单（沿用现有机制） | 首版不做第三方覆盖内置页、不做 iframe 沙箱；插件中心负责展示插件元数据/诊断 |

> **明确不做**：`agent` 插件（无 Agent 概念）、`tool`/MCP/技能类插件、OpenCode/pi 兼容层、插件内任意执行 UI HTML。

### 5.4 Gateway Hooks / Middleware 执行契约

为兼顾扩展能力与网关稳定性，网关 Hook 采用**固定阶段 + 有序链 + 超时隔离 + 可回退**设计（参考 Magpie middleware/Hooks，但改为进程内 Cordis 服务注册）：

| 阶段 | 输入 | 可做 | 回退/默认 |
|---|---|---|---|
| `onRequest` | 请求上下文（client、route alias、协议、模型、请求体克隆、headers，不含密钥）、插件 options | 重写模型/参数/系统提示；返回 `{reject: {status, code, message}}` 拦截请求 | 超时/异常 → 保持原请求；显式 reject 生效并写审计/日志 |
| `onRoute`（可选，只读/建议） | 路由候选与策略结果 | 观察选路、附加 trace 信息；不支持更改候选（避免与 Route 配置双写） | 只读 |
| `onUpstreamRequest` | 每次上游尝试的 URL/headers/body 克隆、provider、model、credential 元数据（不含明文） | 修改上游请求体/headers（如协议补丁、厂商特殊参数） | 仅影响当前 attempt；异常丢弃修改并使用原请求 |
| `onStreamEvent` | 协议流事件（解析后的增量块/非流式响应块） | 修改事件（字段改写、脱敏还原）、返回 `null` 丢弃事件 | 事件级超时（建议 20~50ms）；超时/异常直接透传当前事件；同一请求中连续失败的 hook 可暂时禁用（熔断） |
| `onResponse` | 非流式响应聚合结果 | 修改响应（模型名回写为请求模型、内容变换） | 超时/异常 → 原响应 |
| `onUsage`（Observer） | 请求完成后的用量行（见 5.5） | 异步导出/统计/通知，不可修改响应或计费结果 | 有界队列丢弃并记录指标 |

**执行与安全约束**：
- 链顺序：内置处理（协议翻译、限流、路由）→ 按 `priority` 排序的插件 hook；`onRequest` 总预算建议 1s（可配置上限 3s），超预算未执行 hook 跳过并记录诊断；流式事件逐块处理不得等待慢 IO。
- 每次请求使用请求级上下文对象 `ctx.state` 在 hook 间共享状态；上下文不跨请求泄漏。
- Hook 不能读取或修改底层密钥；只能通过受控的 `ctx.credentialRef` 元数据识别凭证。
- 所有 hook 调用统计：次数、成功率、平均耗时、超时/错误/拒绝次数，供插件中心诊断；不记录请求正文。
- 计费结果由核心计费引擎最终产出；`billing-rule` 只决定单价/倍率，`observer` 只能读取。

### 5.5 核心服务契约（TypeScript 概念接口）

在 `nm-core` 定义稳定的插件契约（类型 + 服务 key），`nm-runtime` / shell 提供注册中心实现，插件只依赖契约，不依赖内部实现：

```ts
// nm-core plugin contracts (concept)
export interface NexmuxPluginRegistry {
  readonly providerAdapters: ProviderAdapterRegistry
  readonly routingStrategies: RoutingStrategyRegistry
  readonly gatewayMiddleware: GatewayMiddlewareRegistry
  readonly pricingRules: PricingRuleRegistry
  readonly observers: ObserverRegistry
  readonly notifiers: NotifierRegistry
}

export interface ProviderAdapter {
  id: string                       // e.g. 'openai-compatible' | 'anthropic-messages'
  displayName: string
  protocols: ProtocolId[]          // upstream wire protocols it speaks
  listModels?(input: { provider: ProviderRef; credential: CredentialRef; signal: AbortSignal }): Promise<UpstreamModel[]>
  testConnection?(input: { provider: ProviderRef; credential: CredentialRef; signal: AbortSignal }): Promise<ConnectionTestResult>
  prepareRequest?(input: UpstreamRequestInput): Promise<UpstreamRequestPatch | void>
  usage?(input: { provider: ProviderRef; credential: CredentialRef; signal: AbortSignal }): Promise<UpstreamUsageSnapshot | void>
  refreshCredential?(input: { provider: ProviderRef; credential: CredentialRef; signal: AbortSignal }): Promise<CredentialPatch | void>
}

export interface RoutingStrategy {
  name: string                     // '<plugin>/<name>' for third-party; built-ins reserved
  label: string
  order(input: RoutingStrategyInput): CandidateRef[] | Promise<CandidateRef[]>
}

export interface GatewayMiddleware {
  name: string
  priority?: number
  onRequest?(ctx: GatewayRequestContext, req: GatewayRequest): GatewayRequest | RejectResult | void | Promise<...>
  onUpstreamRequest?(ctx: GatewayAttemptContext, req: UpstreamRequest): UpstreamRequest | void | Promise<...>
  onStreamEvent?(ctx: GatewayRequestContext, event: ProtocolEvent): ProtocolEvent | null | void | Promise<...>
  onResponse?(ctx: GatewayRequestContext, res: GatewayResponse): GatewayResponse | void | Promise<...>
}

export interface UsageRow {               // onUsage observer payload (no prompt/response body)
  requestId: string; traceId: string; timestamp: string
  source: 'gateway' | 'debug' | 'simulate'
  clientId?: string; routeAlias?: string; requestedModel: string
  providerCode?: string; providerModelId?: string; protocolIn: string; protocolOut: string
  stream: boolean; status: 'success' | 'error' | 'cancelled' | 'unfinished'
  errorType?: string; httpStatus?: number
  latencyMs: number; ttftMs?: number; upstreamLatencyMs?: number
  attempts: number; failover: boolean
  tokens?: { input: number; output: number; cacheRead?: number; cacheWrite?: number; total?: number; source: 'upstream' | 'estimated' }
  cost?: string; billed?: string; margin?: string; currency?: string; priced: boolean
  pricingVersion?: string
}

export interface PricingRule {
  name: string
  priority?: number
  resolvePrice(input: PricingInput): PricingResult | void | Promise<PricingResult | void>
}
```

> 接口为设计示意，实施时按 `nm-core` 的类型与命名规范（kebab-case 文件、无 any、`.js` 导入、领域服务不依赖 Fastify）落地。

### 5.6 插件配置、诊断与审计

- **配置**：扩展 `extension.yaml.configuration.schema/defaults` 校验；实际实例配置在 `config/extensions.admin.yaml` 的扩展 `config` 块（按环境覆盖，密钥/敏感值通过环境 secret 引用，不写入明文配置）；Nexmux 扩展宿主在装配插件前校验并注入；配置变更随扩展重启生效（不做热更新）。
- **插件中心页面（v2 信息架构）**：
  - 顶部概览指标（已安装插件数/可用数、工具与 Prompt 技能数、Lock 校验状态与条目数）+ 全局动作（重载插件、安装插件、刷新）；
  - 三个主标签页：**已安装插件**（搜索、插件卡片：名称/ID/版本/类型/状态/描述/能力计数/授权状态/密钥数，以及配置与授权抽屉、启停、诊断、升级、卸载）；**工具与 Prompt 技能**（搜索、分类卡片、JSON 参数弹窗内联调用 `/api/d/tools/:name/invoke` 或渲染 `/api/d/prompt-skills/:name/render`）；**Lock 与安装**（lock 条目/漂移明细、重载与重新校验、安装/升级来源说明）；
  - 配置与授权改为侧边抽屉（配置 / 授权两个子标签，按 `setupSchemas` 动态渲染字段、secret 不回显；支持 API Key 授权/轮换、OAuth2 授权码与设备码 start/callback/poll、刷新/吊销；销毁确认与调试均使用弹窗，避免卡片内联长表单）；
  - 安装/升级弹窗支持本地目录（白名单）、NPM 精确版本、Git 固定 commit/tag；写操作全部 CSRF 保护并由 `nexmux.console.plugin:manage` 控制；
  - 诊断页 `/console/plugins/:id`：版本/digest、lock 校验、能力/Hook 统计与脱敏实例状态。
- **权限/信任**：
  - 插件为受信任进程内代码，安装需管理员权限/审核；生产要求签名或 lock 校验（沿用 Comlino `verifyLock`/allowUnsigned 策略）；
  - `package.json.nexmux` 仅用于展示，不能作为安全声明；任何插件都不能绕过核心鉴权/计费/日志；
  - 插件不得读取/记录未授权请求正文与凭证；审计记录插件启用/停用/配置/错误。
- **与当前 Comlino 的衔接点（待后续阶段补齐）**：
  1. 扩展配置注入：当前 deployment loader 只加载组件/贡献，不把 desired-state `config` 传给组件；需在 Nexmux 插件宿主（或 Comlino 平台后续版本）读取 lock/desired config 并发布到插件 registry；
  2. 插件契约服务 key 需在 `nm-core`/`nm-runtime` 实现并通过 `ctx.provide` 发布；插件入口声明 `inject: ['nexmux.plugins', 'api']`（或按需订阅）；
  3. 插件开发规范沿用 `cml-design` / `cml-dev` / `cml-check` 与 `pactor-module`。

### 5.7 Magpie 插件概念映射

| Magpie 插件形态 | Nexmux 对应实现 | 差异 |
|---|---|---|
| npm/git/folder + Bun 宿主，动态安装，重启宿主 | Comlino Extension 制品（tgz + lock），`validate/pack/install/plan/apply`，进程内 Cordis Component，重启应用生效 | 无 Bun、无动态运行时下载、无 stdin/stdout RPC 宿主协议 |
| OpenCode Provider 插件 hooks（`config/auth/provider.models/auth.usage/refresh/checkin/action/chat.headers`） | `provider-adapter` 插件：模型目录、连接测试、请求准备/签名、凭证刷新、可选 usage | 不兼容 OpenCode 接口；无本地浏览器 OAuth 交互基线（可由后续插件/前端扩展） |
| 网关中间件 / async request hooks（`onRequest/onProvider/onEvent/onResponse/onUsage`） | `gateway-middleware`（分阶段 hook）+ `observer`（onUsage） | 全部进程内 Cordis 注册，带超时/fail-closed/reject/诊断；流式事件同步优先、严格超时 |
| 自定义 `strategies[name]` | `routing-strategy` 注册中心（`<plugin>/<name>`） | 不允许覆盖内置策略；策略只读快照，结果写 RouteTrace |
| Pricing / 价格来源 / cost 计算 | `billing-rule` + 核心阶梯/时段/倍率计费引擎；`onUsage` 旁路观测 | 计费结果不可被 observer 更改；未定价显式标记，不按 0 计费 |
| 页面/面板（HTML iframe + bridge） | Pactor Module 页面/组件（Comlino frontend module） | 无 iframe JS 沙箱/自定义 HTML；页面纳入 Pactor DSL 与权限资源码体系 |
| Agent 插件 / tools(MCP) / pi 扩展 | **不提供** | Nexmux 不接入 Agent、不提供工具调用服务端代理 |

---

## 6. 数据与契约补充（概念模型）

> 第一阶段为 mock/内存数据，本章定义后续真实后端阶段的数据对象与口径；不涉及具体 DDL 与迁移方言，待进入实现阶段按 Comlino 数据库规范落地。

### 6.1 领域对象

| 对象 | 说明 |
|---|---|
| `Provider` | 供应商（code、名称、类型、协议/能力、baseUrl、超时/代理、描述、状态、标签、健康状态） |
| `ProviderCredential` | 供应商凭证/Key（引用加密密钥、名称、权重、状态、最后使用/探测时间；支持多凭证） |
| `ProviderModel` | 供应商提供的模型目录（上游模型 ID、显示名、模态、上下文/输出限制、能力、推理档位、定价、启用/弃用状态、同步时间、映射） |
| `Route` | 对外逻辑模型/Alias、入口协议/路径、候选集、策略、Stays、规则、状态、当前发布版本、墓碑/删除保护 |
| `RouteVersion` | 不可变路由发布快照（草稿/已发布/已归档），支持 diff 与回滚 |
| `RouteCandidate` | `provider + model + weight + priority + overrides + enabled`，可引用子 Route |
| `RouteRule` | 有序规则（条件 JSON + 动作 + 生效状态） |
| `Client` / `ClientTemplate` | 网关客户端/模板（AppKey 摘要、有效期、授权 Route、配额、限流、预算、标签、来源模板） |
| `PriceBook` / `PriceEntry` | 模型价格版本（分档、缓存价格、时段倍率、币种、生效时间、来源） |
| `UsageRecord` / `RequestLog` | 请求级用量与可观测记录（第 4.4.2 字段）；大字段按策略可选 |
| `RequestAttempt` | 单次上游尝试（provider/credential/model、状态、错误分类、耗时、上游请求 ID） |
| `BillingRecord` | 请求级计费结果与快照（成本/计费/毛利/币种/价格版本/未定价标记） |
| `Budget` / `QuotaRule` / `RateLimitRule` / `QuotaWindowSnapshot` | 预算、配额、限流与窗口历史 |
| `AlertRule` / `AlertEvent` | 告警规则与触发事件 |
| `MetricAggregate` | 按时间粒度（分钟/小时/天）预聚合的指标桶 |
| `PluginState` | 运行时插件注册信息与诊断（来源于扩展 lock/运行时 registry，不落业务表） |

### 6.2 计费口径公式（示意）

```text
每次请求：
tokenCost =
  inputTokens / 1e6 × tier.inputPrice × timeMultiplier
+ outputTokens / 1e6 × tier.outputPrice × timeMultiplier
+ cacheReadTokens / 1e6 × (tier.cacheReadPrice ?? 0) × timeMultiplier
+ cacheWriteTokens / 1e6 × (tier.cacheWritePrice ?? 0) × timeMultiplier
+ fixedFee(如有)
cost   = tokenCost × providerCostRate（默认 1）
billed = tokenCost × routeClientBillingRate（默认 1，可被 Client 规则覆盖）
margin = billed - cost
```

- 所有价格在请求开始时按快照解析并缓存；请求结束只做乘法，不在响应热路径查询配置表。
- 上游 usage 缺失时使用估算并标记 `usageSource=estimated`；无匹配价格时 `priced=false`，在报表中单列且不计入总收入/成本（不视为免费）。

### 6.3 对外 API 补充概念

**网关数据面 `/v1/**`**：见 4.3.1；鉴权优先支持 `Authorization: Bearer <AppKey>` 与 `x-api-key`；支持 `X-Request-Id` 透传/生成、`traceparent`、返回用量头（可选 `x-nexmux-request-id`、`x-nexmux-route`）。

**管理面 `/api/d/**`（控制台，按阶段补真实端点；第一阶段仍以 mock 契约先行）**：

| 领域 | 主要端点（概念） |
|---|---|
| Provider | `/api/d/providers/**`、`/models`（目录同步/刷新）、`/credentials/**`、`/connection-test`、`/health` |
| Route | `/api/d/routes/**`（含 candidates/rules）、`/versions`、`/publish`、`/rollback`、`/simulate`、`/decisions` |
| Client | 保留 `/api/d/clients/**`、`/client-templates/**`；补充 `/budgets`、`/usage-summary`、`/access-guide`（可从详情拼装） |
| Monitor | `/api/d/monitor/overview`、`/metrics`、`/call-logs/**`、`/availability`、`/alerts/**`、`/route-traces/:requestId` |
| Billing | `/api/d/usage/**`（按模型/供应商/路由/客户端）、`/prices/**`、`/costs/**`、`/statements/**`、`/budgets/**`、`/quotas/**` |
| Gateway | `/api/d/gateway/status`（快照 revision、协议、监听信息） |
| Plugin | `/api/d/plugins`（只读列表/诊断）、`/api/d/plugins/:id/diagnostics`、`/api/d/plugins/:id/config`（读取 schema 与脱敏配置） |

---

## 7. 对第一阶段页面与 mock 的增量改造建议（可先于真实后端）

若希望页面端先按本文定型，可在当前 mock 体系上做一轮“页面 + mock 契约”调整（不引入数据库）：

1. **菜单收敛**：从应用 sitemap 移除“模型资产→模型”；将 `model-*` 页面迁入 `provider-detail` 上游模型页签或退化为只读重定向；保留并增强 Provider/Route/Client 页面。
2. **Provider 详情增强**：增加上游模型列表/同步模拟、凭证列表、健康与探测、关联路由、用量摘要；mock store 增加多凭证/模型目录字段。
3. **Route 详情增强**：候选/策略（新增策略选项）、规则列表、版本/回滚（已有 mock）、模拟调用（已有）、决策轨迹展示；mock 增加 rules/decision trace。
4. **新增监控页面 mock**：实时监控（指标卡/趋势）、告警列表；请求日志详情展示失败转移链与计费快照。
5. **新增用量与计费页面 mock**：定价管理（分档/倍率/未定价提示）、预算与额度（客户端/路由预算、窗口历史）、客户账单视图；保留现有用量/成本页面并增加路由维度与导出。
6. **新增网关接入页与插件中心 mock**：网关端点/快照状态/协议矩阵；插件列表、能力标签、诊断指标（静态/mock）。
7. **保留第一阶段边界**：仍无数据库/实体/迁移；mock 数据由 `MockStore` 持有，契约测试同步更新（移除 Model 菜单后保证页面-API 契约仍绿）。

---

## 8. 实施阶段建议

| 阶段 | 内容 | 退出条件 |
|---|---|---|
| **A. 页面与契约收敛（mock 阶段可并行）** | 菜单重构（移除独立模型菜单）、Provider/Route 增强、监控/计费/插件中心 mock 页面与契约测试；补充新 mock fixtures | 35 页基线更新；页面契约测试覆盖所有新页面与 `/api/d/**`；无数据库 |
| **B. 领域核心与网关真实化** | `nm-core` 领域模型与仓储/服务、迁移；`nm-runtime` 网关管线、协议适配/翻译、鉴权/限流/配额、路由引擎与快照、发布/回滚、Provider 模型同步/凭证加密、Client 接入 | `/v1/chat/completions` 等协议闭环；流式/工具/reasoning 保持；失败转移与冷却可观测；与 mock 页面契约一致 |
| **C. 监控与计费完善** | 请求日志/尝试/决策轨迹落库；指标聚合；告警；价格薄/版本/分档/倍率；请求计费与预算/配额；账单/导出；测试覆盖边界与未定价 | 每次调用可追溯到请求日志与计费快照；预算/配额可拦截；报表/CSV 可对账 |
| **D. 插件体系落地与示例** | `nm-core` 插件契约与注册中心；内置基础 adapter/strategy/middleware/observer；示例插件（Provider Adapter、Gateway Middleware、Routing Strategy、Billing Rule、Observer）；插件中心诊断页；扩展配置注入补齐 | 示例插件可经 `validate/pack/install/plan/apply` 接入；hook 超时/错误隔离测试通过；插件失败不影响核心网关稳定性 |
| **E. 运维与生产化** | 多实例/共享限流配额；Prometheus/OTLP 导出；密钥管理/签名/审计；容量与性能压测；后续拆 `standalone` 壳 | 性能基线与故障演练通过；文档/运维手册同步 |

---

## 9. 验收清单（功能补充目标）

- [ ] 一级导航不再出现独立“模型”菜单；供应商详情可完成上游模型同步/启停/能力/定价/映射，路由可引用供应商模型。
- [ ] Route 支持候选/策略（至少 6 种，含加权/优先级/轮询/最低成本/延迟/上下文适配）、粘性会话、规则、草稿/发布/回滚、模拟调用与决策轨迹。
- [ ] 网关提供 `/v1/chat/completions`、`/v1/responses`、`/v1/messages`、`/v1/models`（可选 Embeddings）；流式、工具调用、reasoning 保留；同协议直通。
- [ ] 网关完成 Client 鉴权、路由授权、RPM/TPM/并发限流、配额与预算校验，支持失败转移/冷却/超时/取消。
- [ ] 监控覆盖指标、请求日志、决策轨迹、可用性、告警；可按 Client/Route/模型/Provider/凭证/协议/错误类型钻取；正文留存策略与保留天数生效。
- [ ] 计费覆盖价格版本/分档/缓存 token/时段倍率/计费倍率/币种；请求级成本/计费/毛利可追溯；未定价显式标记并在报表列出；支持用量/成本/账单视图与 CSV 导出。
- [ ] 客户端接入能力保留：Client/模板 CRUD、启停、AppKey 轮换、路由授权、配额/限流、模板创建、接入指引；新增预算/告警与用量进度。
- [ ] 插件体系基于 Comlino 扩展 + Cordis 组件 + Pactor 模块：Provider Adapter、Routing Strategy、Gateway Middleware、Billing Rule、Observer、Notifier 扩展点可用；插件中心可查看状态/诊断；无 Bun/OpenCode/pi 第二套运行时。
- [ ] 明确不包含：Agent 管理/配置、MCP/工具/技能/Library/Subagent、支付与发票、Remote 多机同步、任意 HTML iframe 插件页面。

---

## 10. 附录：Magpie 文档调研清单（2026-12-28）

本次调研覆盖（中/英文文档与 llms-full 汇总）：

- 快速入门与整体架构：<https://usemagpie.ai/docs/zh/start>（Providers / Agents / Gateway / Routing groups / Usage / CLI）
- 路由与故障切换：`docs/routing-groups`（多账号/Key 路由策略、Stays、路由组、规则、组中组）
- 意图路由：`docs/intent`（分类器、规则匹配、降级与缓存）
- 配额与用量：`docs/quota`（配额窗口、历史、告警、API）、`docs/usage`（请求用量/成本/价格来源/导出）
- 插件开发：`docs/zh/plugins`、`docs/plugins`（Provider 插件、auth/provider 模型 hooks、usage/refresh/checkin/action、model load/tag、网关中间件、异步请求钩子、strategies/onUsage、页面/面板、宿主协议、发布测试）
- 隐私与扩展生态：`docs/masking`、`docs/privacy`、`docs/library`、`docs/mcp-router`、`docs/remote`
- 调研站点辅助：`/llms-full.txt`、`/sitemap.xml`

调研结论已按第 1.2 节取舍表落入 Nexmux 的菜单、路由、网关、监控、计费与插件设计中；与 Magpie 最关键的差异是：**Nexmux 是纯服务端模型网关与控制台，不接 Agent、不做客户端配置改写，也不复用桌面端插件运行时，而是在 Comlino + Cordis + Pactor 框架内建设插件体系**。
