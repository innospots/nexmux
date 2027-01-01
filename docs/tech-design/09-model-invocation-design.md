# 09 模型调用技术方案

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（目标生产架构；当前第一阶段无真实 `/v1/**` 网关，仅 Mock 页面与调试模拟） |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [接口设计](./04-api-and-interface-design.md) · [扩展与插件](./05-extension-and-plugin-system.md) · [熔断限流](./11-circuit-breaker-and-rate-limiting.md) · [监控](./06-monitoring-design.md) · [数据采集](./08-data-collection-and-aggregation.md) · [安全权限](./10-security-and-permissions.md) |

## 1. 目标与边界

目标：在 `nm-runtime` 中实现 OpenAI/Responses 等协议兼容的模型网关入口，完成鉴权、限流、路由解析、策略调度、Failover、协议适配、流式输出、用量采集与计费，并符合热路径零 DB、低延迟、可观测、可扩展的架构约束。

**部署形态无关**：上述全部运行时逻辑均实现于 `packages/nm-runtime`，可装配进 `apps/gateway`（独立数据面壳）或 `apps/console`（单应用内嵌 runtime，不部署 gateway 也可对外提供完整 `/v1/**` 调用能力）；`apps/gateway` 仅是超轻量组合/启动壳。两种形态使用同一 `nm-runtime` 实现、同一协议/计费/校验逻辑与同一契约测试，外层路由前缀（`/v1/**`）由 runtime 端点注册统一提供。

本文聚焦调用执行链路的**技术实现**；权限模型见 10，限流/熔断细节见 11，日志/计量落库见 07/08。

> **路由注册约定**：`/v1/**` 不属于 Comlino `ApiRegistry` 的 `/api/` 业务路由命名空间（`ApiRegistry` 校验业务路由必须以 `/api/` 开头），由 `nm-runtime` 的声明式 `GatewayRouteRegistry` 统一登记路由元数据（id/method/path/access/responseMode/schema/契约测试），禁止散落裸 Fastify 路由；这是外部协议兼容面的受控架构例外（见 04 §3、12 §4.3）。`/api/d/**`、`/api/internal/**` 仍全部走 `ApiRegistry`。

## 2. 调用管线总览

```text
POST /v1/chat/completions | /v1/responses | /v1/embeddings
  │
  ├─ 0. HTTP 入口：requestId、traceparent、读取 body（大小限制、超时）
  ├─ 1. AppKey 鉴权：从 Authorization/x-api-key 解析 secret → 定位 client/appKey（快照+HMAC 校验）
  │     失败：401 NMX_AUTH_INVALID / NMX_AUTH_EXPIRED / NMX_AUTH_DISABLED
  ├─ 2. 请求规范化：Zod 校验、协议能力检查、提取 model/stream/参数摘要、估算 token（用于 TPM 预检）
  ├─ 3. 模型解析：model 字符串（对外模型 ID/route alias/code）→ RouteSnapshot（不存在 404 NMX_MODEL_NOT_FOUND；不经过逻辑模型）
  ├─ 4. 客户端授权：client.route_grants 是否含该 route、客户端状态/有效期、allowModelList（/v1/models）
  ├─ 5. 速率与配额预检：RPM/TPM/并发/配额（客户端规则；单实例 rate-limiter-flexible 内存计数，多实例数据库 `nm_limit_counter` 原子计数；HARD 拒绝/ SOFT 告警）
  ├─ 6. 路由执行：规则匹配 → 候选成员（直接为 ProviderModel）过滤（启用/健康/熔断/能力/上下文）→ 策略排序 → 候选列表
  ├─ 7. 并发与队列：P-Queue（按 provider/credential/route 分组）等待或拒绝（429/503）
  ├─ 8. 逐候选尝试循环（Cockatiel 超时/重试/熔断）：
  │      8.1 解析凭证引用（CredentialResolver）
  │      8.2 ProviderAdapter.prepareRequest（内置协议构建 → 插件适配器 `adapters(context).prepareRequest` 补丁 url/headers/removeHeaders/query/body，5s 超时校验）→ 上游 HTTP（Undici）流式/非流式
  │      8.3 首包/首 token 监控；成功则流转换返回；失败可重试/切换下一候选
  ├─ 9. 响应转换：协议适配（IR → 下游协议）；流式逐事件 SSE；非流式聚合
  ├─ 10. 用量/计费：usage 提取/估算 → 成本方案（providerModel）+ 售价方案（route/member）快照 → Decimal 计算 → 事件入队（Observer/Live/Prometheus）
  └─ 11. 收尾：`nm_request_log` 与 attempt/decision/billing 事件、访问日志、释放资源（AbortController、并发名额、SSE）
```

顺序设计说明：
- **鉴权先于路由与限流**：避免未授权请求消耗配额/泄露模型存在性；AppKey 校验需 O(1)（快照含 AppKey 摘要）。
- **TPM 预检/结算**：TPM 限流需在请求前按估算 token 预扣、请求结束后按实际 usage 补差（见 11 文档）。
- **限流在路由之前还是之后**：客户端级限流/配额在路由前；路由/供应商模型/供应商级限流可在解析路由后进行（若规则绑维度）；两阶段均可记录。
- **路由选择在排队之前**：候选列表确定后再进入候选队列，避免占用队列却无可用候选。

## 3. 协议适配层（Protocol Adapter + IR）

### 3.1 内部中间表示（IR）

为避免 N×M 协议互转爆炸，定义统一中间表示（`nm-runtime/src/protocol/ir.ts`）：

```ts
interface GatewayRequestIR {
  protocolIn: ProtocolId                 // openai-chat | openai-responses | anthropic-messages | ...
  model: string                          // 对外模型（route alias）已解析前
  stream: boolean
  messages: MessageIR[]                  // role/system/user/assistant/tool + content parts (text/image/...)
  system?: string[]                      // 系统提示词（从 messages 中抽取或独立）
  tools?: ToolDefIR[]
  toolChoice?: ...
  parameters: { temperature?: number; topP?: number; maxTokens?: number; ...; reasoningEffort?: string; extra?: Record<string, unknown> }
  responseFormat?: ...
  raw: Record<string, unknown>            // 原始请求（仅用于协议特有字段/透传，脱敏不入日志）
}

interface GatewayResponseIR {
  id?: string; model?: string; createdAt?: number
  choices?: Array<{ index: number; message: MessageIR; finishReason?: string }>
  output?: unknown[]                     // Responses 风格输出（按适配器映射）
  usage?: UsageIR                        // inputTokens/outputTokens/cacheRead/cacheWrite/total
  raw: Record<string, unknown>
}

type StreamEventIR =
  | { type: 'start'; id?: string; model?: string }
  | { type: 'text-delta'; index?: number; text: string }
  | { type: 'reasoning-delta'; index?: number; text: string }
  | { type: 'tool-call-delta'; index?: number; id?: string; name?: string; argumentsDelta?: string }
  | { type: 'tool-call-done'; ... }
  | { type: 'usage'; usage: UsageIR }
  | { type: 'finish'; reason?: string }
  | { type: 'error'; error: GatewayError }
```

- Adapter 负责双向映射：`parseRequest(inbound) → GatewayRequestIR`、`buildUpstreamRequest(ir, model/provider) → UpstreamRequest`、`parseResponse(upstream) → GatewayResponseIR`、`parseStreamEvent(upstreamEvent) → StreamEventIR[]`、`serializeResponse(ir, outProtocol) → downstream response`、`serializeStreamEvent(StreamEventIR, outProtocol) → SSE bytes`。
- 协议特有字段放在 `raw`/`parameters.extra` 透传给同协议上游；跨协议时由适配器映射可映射项，未知字段按策略丢弃/报错（配置 allowPassthrough）。
- 支持协议（逐步）：
  - 入站：OpenAI Chat Completions、OpenAI Responses、Anthropic Messages、OpenAI Embeddings（模型/网关 enabled protocols 白名单）；
  - 出站/上游：openai-chat、openai-responses、anthropic-messages、gemini（Google Generative AI）、openai-compatible（归一化为 openai-chat）、embedding providers（OpenAI-compatible / Gemini）；常见协议适配器内置在 `protocol/adapters`，供应商模板由默认供应商插件 `default-providers` 提供（一个插件多个供应商定义），特殊协议/接入通过插件 `adapters(context)` 返回标准适配器（`id/protocols/upstreamProtocol/prepareRequest`）与模板 `adapterId` 扩展，由 Runtime 在每次上游请求前调用；插件停用/卸载后引用该适配器的既有供应商不会静默回退内置协议，并在 `/api/d/provider-diagnostics` 标为不可用。
- 能力矩阵：流式、tools/function calling、reasoning/thinking、vision、embeddings、response_format；路由/模型能力不匹配时在候选过滤阶段剔除或返回 400。
- 转换细节（示例）：
  - Chat ↔ Responses：messages 与 input/instructions 互转；tool calls 结构与事件类型映射；usage 字段归一化；
  - Chat ↔ Anthropic：system 提取、messages role/content 转换、stop_reason → finish_reason、cache_read/cache_write usage 映射；
  - 流式事件：统一转 `StreamEventIR`，再由下游协议序列化器生成 SSE（OpenAI `data:` 行 / Responses `event:`+`data:`）；
  - 模型名回写：响应中的 `model` 返回请求的对外模型 ID（不泄露内部模型/供应商）。

## 4. 路由执行引擎

### 4.1 模型解析与校验

- `model` 字段解析顺序：去除首尾空白后按 `alias` 精确匹配 → `nm_route.code` 精确匹配 → 不匹配返回 404（开放错误格式）；区分大小写。
- `model` 映射到 RouteSnapshot 后（路由成员直接引用 `providerModelId`，不经过逻辑模型/ModelCatalog 选路）：
  - 状态必须 `ENABLED`（草稿/停用不可用于网关）；
  - 客户端 `route_grants` 必须包含该 route 且启用；
  - 若客户端 `allow_model_list=false` 则 `/v1/models` 不返回或 403；
  - 请求协议必须被 client 的 `external_protocols` 与 route 的 `protocol/path` 允许（协议不匹配 400/404 明确错误）。

### 4.2 规则匹配（RouteRule）

- 输入：`GatewayRequestIR` + 请求元数据（agent、时间、headers 中的 session/agent、请求体 JSON、消息列表）。
- 规则顺序：`enabled=true` 按 `priority`/`order_index` 升序评估；同一规则内多条件 **AND**；多规则按排序 **首个命中优先**，命中后不再评估后续规则；未命中任何规则则使用路由的默认成员集合与策略。
- 条件类型（与编辑器一致）：
  - `body_field`：请求体指定 JSON 字段（路径/值比较：eq/ne/in/contains/regex/gt/lt/exists）；
  - `system_prompt`：系统提示词内容匹配（contains/regex 等）；
  - `last_user_message`：最后一条用户消息内容匹配；
  - `message_content`：全部/指定角色消息内容匹配（关键词/正则）；
  - `conversation_length`：对话轮数/消息数/tokens 阈值（如 `> 10 轮`、`< 2000 tokens`）；
  - `agent`：请求来源 Agent 标识匹配（`X-Agent` 或元数据）；
  - `time_window`：星期/时间段范围（按服务时区或配置时区）。
- 规则动作/目标：命中后把请求分发到指定目标模型集合（`targets_json`：可能多个模型），后续按目标集合可再走指定/默认策略；无目标则跳过/报配置错误（发布时校验）。
- 规则匹配安全与性能：预解析/正则编译缓存于快照构建；对超大消息限制匹配长度/超时；条件求值不得执行用户表达式（只做声明式比较，避免 ReDoS：正则限制长度/超时或禁止危险模式）。
- 决策轨迹：记录命中的规则 id/名称、条件摘要、目标模型、未命中原因（debug/decision），写入 `RouteDecisionEvent`。

### 4.3 意图判断模型（可选）

- 路由可在 `nm_route.config_json.intentModels[]` / 路由配置中配置意图判断模型；当请求命中需要意图分类的场景/规则时，调用轻量分类模型判断意图，将结果用于候选选择/规则路由（具体策略由路由配置决定）。
- 约束：意图模型调用走同一 Provider/适配器/熔断/超时体系；有独立小超时（如 2s）与失败回退（意图判断失败时按默认策略继续，不阻断主请求）；结果缓存可选（按请求摘要哈希，注意隐私）；意图判断调用计入用量/成本并记录 attempt（`source` 可标记内部/分类，需在计费报表区分）；不递归调用路由/网关（防循环）。

### 4.4 候选过滤与策略排序

1. **候选集**：命中的规则目标集合（或 route.members 全部）。每个成员本身就是对一个 `nm_provider_model` 实例的引用；仅取成员 `status=ENABLED` 且 `nm_provider_model.enabled=1`、供应商启用、凭证可用且存在有效凭证材料的候选。
2. **过滤**：
   - 健康状态（route.health_filter）：跳过供应商/模型/凭证处于熔断 OPEN 或健康 down 的候选（可配置是否允许 half-open 探测）；
   - 能力匹配：按 `nm_provider_model.config_json`（默认参数/能力/上下文/模态）与路由成员 override 校验协议/流式/工具/视觉/上下文窗口/参数约束；
   - 配额/限流：该候选/供应商/凭证有可用额度（若规则按该维度）；模型可用（Provider key 已配置/有效）；
   - 动态匹配模式：`route.dynamic_match_pattern` 可动态纳入匹配的 provider model（按快照中 `providerModels` 的 `modelFamily/upstreamModelId`，正则/通配符，限制结果上限避免爆炸）。
3. **策略排序**（内置，snapshot 中确定；插件策略扩展）：
   - `FIXED`：仅使用首个主成员（`memberRole=PRIMARY` 且 order 最小），主成员失败不自动切换其它成员；需要故障切换需改用 `PRIORITY`/`FAILOVER` 策略；
   - `PRIORITY`：按 `nm_route.config_json.members[]` 的 `order/priority` 升序；
   - `WEIGHTED` / `BALANCED`：按权重加权选择（会话粘性开启时按会话哈希保持同一成员）；失败按权重/优先级回退；
   - `FAILOVER`：主备顺序（primary → fallback），主不可用/失败切换；
   - `CHEAPEST`：按定价快照成本（计费单价 × 预估 token）从低到高；
   - `FASTEST`：按最近滚动窗口 P95 延迟/健康从低到高（无数据时按配置顺序）；
   - `ROUND_ROBIN`：按顺序轮询（可选）。
   - 插件策略 `order(input)` 返回候选顺序；超时/异常回退内置默认策略并写诊断。
4. **结果**：有序候选列表（含 `providerModelId`、provider、`modelFamily`、成本/售价方案解析结果），并写 `RouteDecision` 候选摘要；策略为随机/加权时需保证同会话粘性（若开启）与安全随机/确定性选择（可复现测试）。

### 4.5 决策规则信息（供监控/流水）

每次请求计算并透出：
- `strategy` / `strategyLabel` / `strategySummary`（来自路由/路由组配置）；
- `ruleCode`（策略编码）、`ruleName`（如 `优先级策略` / `故障切换` / `无可用成员`）、`ruleSummary`（如 `按优先级规则命中 o4-mini`）、`ruleDetail`（策略/规则详情，可由配置生成）；
- `steps[]`：`鉴权通过 · 入口网关 {gateway}` → `命中路由组 {group} · 策略 {strategyLabel}` → `{ruleSummary}` → `上游 {provider} · {model} 返回 HTTP {status}`；
- `fallbackChain[]`（尝试序列与切换原因）。
这些信息直接写入 `nm_request_log.trace_json.decision` 并填充实时流水事件（与第一阶段 Mock 接口字段一致）。

### 4.6 工具与技能扩展（ToolRegistry）

- 工具是给模型调用的代码工具封装定义（`id/title/description/inputSchema/outputSchema/handler`），**全部由 `plugins/tools/*` 插件注册到 `ToolRegistry`**（核心包不内置具体工具/技能/提示词/MCP/搜索实现，见 [05](./05-extension-and-plugin-system.md)）；MCP 功能插件将 MCP Server 的 tools 映射注册为工具。工具可作为模型请求的 `tools`/函数调用能力来源，也可由控制台/工作流通过 `POST /api/d/tools/:toolId/invoke`（资源 `nexmux.console.tool:invoke`）或运行时 `/v1/tools/:toolId/invoke` 调用；未安装/停用相关插件时工具目录为空，基础对话调用不受影响。
- 模型请求侧：路由/模型配置可声明启用哪些工具（或透传客户端 tools，按安全策略白名单）；协议适配器负责 `tools/tool_calls` 字段在 IR 与上游/下游协议间映射；执行工具调用时（若网关/工作流执行）按工具 schema（标准 Schema，YAML）校验入参/出参，受超时/取消/授权（管理面调用资源码 `nexmux.console.tool:invoke`；运行时 `/v1/tools/:toolId/invoke` 使用 AppKey/client 授权配置，不套用用户 IAM 资源码）/限流配额约束，执行结果与错误写入请求上下文/追踪（不泄露插件内部密钥）；工具调用不应阻塞流式响应（可并行/异步执行）。
- 提示词技能（Prompt Skill）：按路由/模型/场景选择并注入系统提示或模板变量；由 `plugins/tools/*` 插件提供（如常见提示词包，一技能一文件），核心只提供契约/注册表；变量经 schema 校验，模板版本化；不直接持有密钥；可绑定可用工具列表；插件移除后技能目录为空且不影响基础调用。
- 工具/技能错误分类与普通请求一致（校验失败 400、权限 403、超时 504、执行失败 502/500 映射）；工具执行不改变核心鉴权/计费/审计边界。

## 5. 上游调用（Undici + 凭证 + 流式解析）

### 5.1 上游 HTTP 客户端

- 每个 Provider（或全局）维护 Undici `Pool`/`Agent`：连接池大小、pipelines、connect timeout、headers timeout、body timeout 按配置（Provider 高级参数 + service settings 默认）；启用 keep-alive。
- 上游 URL：Provider `base_url` + 适配器路径（如 `/chat/completions`、`/responses`、`/messages`），URL 归一化与 SSRF 防护见 10。
- 每次尝试绑定 `AbortController`/`AbortSignal`（客户端断开、首 token 超时、总超时、关闭进程时中止）；通过 `signal` 传入 Undici `request`；确保取消时释放连接/流。
- 上游请求头：适配器根据协议生成，Provider 高级配置中的额外请求头（模板/变量替换，如 `{apiKey}` 只通过凭据注入，不写日志）；不覆盖安全关键头；`User-Agent` 可配置。
- 上游请求体：由适配器从 IR 构造；参数覆盖（路由/模型/请求级允许范围，如 `reasoning_effort`、max_tokens 上限）；禁止客户端通过 `extra_body` 注入内部控制字段（白名单）。

### 5.2 凭证解析

- `CredentialResolver(credentialRef)`：从受控 SecretStore/加密表解密 Provider API Key（仅内存短暂持有，不进入上下文/日志/事件）；按凭证权重/优先级/健康与熔断选择；支持凭证轮换/失效标记（调用 401/403 时标记该凭证 invalid 并触发刷新/告警，必要时切换同 Provider 其他凭证）。
- 未配置/Key 无效：候选在过滤/尝试阶段返回明确错误（`NMX_PROVIDER_KEY_MISSING/INVALID`），不调用上游；可按路由策略切换其他候选。
- 凭证明文只出现在发往上游的请求头中；访问日志/Trace/错误对象必须脱敏。

### 5.3 流式处理（SSE + eventsource-parser）

- 请求 `stream: true` 时向上游发送对应流式请求；检查响应状态/Content-Type；使用 Undici 响应 body 流（Node stream/Web Stream）读取。
- 解析：
  - SSE（OpenAI/Anthropic/Responses）：逐块喂给 `eventsource-parser`（流式解析 `event:`/`data:`/`id:`/注释），得到事件文本/JSON；适配器 `parseStreamEvent` 转 `StreamEventIR`；
  - 非 SSE 的流（若上游返回 NDJSON/自定义）由适配器处理；
  - `[DONE]` 标识、错误事件、usage-only chunk（`stream_options.include_usage`）处理；无 usage 时估算。
- 输出：
  - 下游协议序列化（OpenAI Chat：`data: {chunk}\n\n` + `data: [DONE]\n\n`；Responses：事件名 + data；Anthropic：event + data）；立即 flush，不聚合整包；禁用 Nagle/压缩缓冲（HTTP 响应 `flushHeaders` + 逐块 write）。
  - 首 token 记录：收到首个 content/reasoning 增量（非空）时间 - 请求开始时间 = TTFT。
  - 客户端断开：Abort 上游并停止写入；记录取消状态与已产生用量（可估算或上游 final usage 无法获取时估算）。
- Failover 与流式：**仅允许在向客户端发送第一个流事件（或响应头/首个数据）之前**切换候选/重试；一旦开始输出给客户端，后续上游失败只能发送 error 事件并结束，不能替换已输出内容。
- 心跳：在等待上游首 token 或长时间无事件时按配置发送 SSE 注释 `: ping`（不污染数据事件），防止代理超时；心跳不计入 TTFT。
- 非流式：聚合上游响应为 IR 再序列化下游；超时/错误重试与流式相同的首包前策略。

## 6. 重试、失败转移（Failover）与超时

详细策略库见 [11 文档](./11-circuit-breaker-and-rate-limiting.md)，此处定义调用语义：

### 6.1 错误分类

| 类别 | 示例 | 可重试/切换 | 说明 |
| --- | --- | --- | --- |
| 请求错误（不可重试） | 400 参数错误、413 过大、401 上游 key 无效（需凭证切换/标记） | 否（凭证无效可切换同 provider 其他凭证/下一候选） | 不触发熔断（401/403 凭证错误可触发凭证级故障） |
| 限流（上游 429） | 429、Retry-After | 有限重试/可切换候选 | 遵守 Retry-After；记录限流指标；供应商/凭证级冷却 |
| 上游服务错误（可重试/切换） | 500/502/503/504、连接失败、重置 | 是 | 受重试次数/熔断/候选列表约束；可切换下一候选 |
| 超时 | 连接/首包/首 token/总时长超时 | 可切换/重试（首 token 前） | 触发熔断计数；首 token 后不可切换 |
| 客户端错误/断开 | 客户端取消、协议解析失败 | 否 | 记录 CANCELLED/ERROR，不重试 |
| 内容/策略错误 | 模型不支持参数/协议不匹配 | 否 | 在候选过滤/校验阶段尽量前置 |

### 6.2 重试与切换语义

- 候选循环（Failover）：
  ```
  candidates = strategyOrder(filteredCandidates)
  for attempt = 1..maxAttempts(route/global config):
    candidate = candidates[attempt-1]（或同候选重试策略先于切换，按配置）
    try: call upstream with timeout policy & circuit breaker
    catch error:
      record attempt + classify
      if !canRetryOrSwitch: break
      if attempt reached max: break
  ```
- 重试次数：按路由/Provider/全局配置（如默认 1 次重试/最多 3 个候选）；只对可重试错误；同一候选重试（连接失败/429 遵守 Retry-After）与切换候选（5xx/超时/熔断）按策略优先级；避免对同一故障上游重复打爆（熔断打开即跳过候选）。
- 重试退避：指数退避 + 抖动（如 100ms/300ms/… 上限 2s），流式首包前超时短（按配置）；受请求总超时预算约束（不要在调用方已取消/将超时前继续重试）。
- 熔断（Cockatiel）：以 provider+`providerModelId` 或 credential 为目标；当错误率/连续失败达到阈值打开，候选过滤跳过 OPEN 目标；HALF_OPEN 探测一个请求；具体参数与状态同步见 11。
- 并发/队列（P-Queue）：按 provider/credential/route 限制并发；等待超时/队列满返回 `NMX_QUEUE_FULL`/`429`/`503`（按配置）；成员全忙且配置“成员全都忙”时按路由配置排队/拒绝/切换。
- 超时层次：
  1. 客户端总超时（可按部署/路由配置）→ 终止请求；
  2. 上游连接超时（框架 Settings `nexmux.service.upstreamConnectTimeoutMs` 默认 + Provider 覆盖）；
  3. 首包/首 token 超时（route/Provider 高级参数“首字超时”）；
  4. 上游请求/body 超时（Undici bodyTimeout，流式按空闲超时或总时长配置）；
  5. 整体重试预算（超过则不再重试/切换，返回明确错误）。
- 取消传播：客户端断开 → AbortController 取消 Undici 请求、清理流、释放队列/并发、记录 CANCELLED，停止计费按实际/估算 usage 处理。

### 6.3 错误响应映射

| 场景 | HTTP | 协议错误码（`error.code`） | type |
| --- | --- | --- | --- |
| AppKey 缺失/无效/过期/禁用 | 401/403 | `NMX_AUTH_INVALID` / `NMX_AUTH_EXPIRED` / `NMX_AUTH_DISABLED` | `authentication_error` / `permission_error` |
| 模型不存在/未授权/停用 | 404/403 | `NMX_MODEL_NOT_FOUND` / `NMX_ROUTE_FORBIDDEN` / `NMX_ROUTE_DISABLED` | `invalid_request_error` / `permission_error` |
| 请求体校验失败 | 400 | `NMX_INVALID_REQUEST`（附 param） | `invalid_request_error` |
| 限流 | 429 | `NMX_RATE_LIMITED` | `rate_limit_error` |
| 配额超限 | 429 | `NMX_QUOTA_EXCEEDED` | `insufficient_quota` |
| 无可用候选/全部失败 | 503 | `NMX_NO_AVAILABLE_MEMBER` / `NMX_UPSTREAM_UNAVAILABLE` | `upstream_error` / `server_error` |
| 上游超时 | 504 | `NMX_UPSTREAM_TIMEOUT` | `timeout_error` |
| 上游 4xx（除 429/401） | 透传或 502（按适配器映射） | `NMX_UPSTREAM_ERROR` / 上游错误码 | `invalid_request_error` / `upstream_error` |
| 队列满/忙 | 429/503 | `NMX_QUEUE_FULL` / `NMX_OVERLOADED` | `rate_limit_error` / `server_error` |
| 内部错误 | 500 | `NMX_INTERNAL_ERROR` | `server_error` |

- 流结束后发生的错误不改变 HTTP 状态（已发送 200），通过协议内 error 事件发送（OpenAI 流式 error chunk / Responses `error` event），并确保连接关闭。
- 错误响应不得透传上游原始错误中的敏感信息/内部 URL/凭证；对外使用映射后的消息（可选在受控日志中保留脱敏 upstream error 摘要）。

## 7. 用量提取与估算

- 上游非流式：读取 `usage` 字段（prompt/completion/total、cache_creation/cache_read 等按适配器归一化为 `UsageIR`）；流式：OpenAI `stream_options.include_usage` 最后 chunk 或按上游协议最终事件（Anthropic message_delta usage）；Responses 事件 usage 汇总。
- 缺失时估算：
  - 输入 token：按模型 tokenizer（可插拔 tokenizer 包/规则）估算；无 tokenizer 时按字符/语言启发式（标注估算）；包含 messages/tools/system。
  - 输出 token：流式累计文本近似；非流式从响应文本估算。
  - 标记 `usage_source=ESTIMATED`；误差不影响请求，但报表可见并在计费中按规则处理（仍计费但注明）。
- 使用上游返回的 usage 作为优先事实来源；缓存读写 token 单列；embedding/图片等按协议/模型计费单位扩展（PricingRule 插件可处理特殊计费）。
- 用量字段进入 `nm_request_log`（标量 + `usage_json` + `cost_json`）/ `UsageEvent`，流式在结束/中断时也尽量落库已产生 usage（无法获取则估算）。

## 8. 调试与模型测试调用

- 产品页面「模型测试（供应商）」「模型调用测试（模型详情）」「网关对话」：真实阶段分别走：
  - 供应商模型测试：Runtime 内部调试调用（不经过外部 AppKey；权限 `debug:invoke`/对应模型管理权限），选择供应商/模型/协议/系统提示词，流式返回；记录 source=DEBUG 的 nm_request_log（不占外部网关配额，但有调试日配额与开关）；
  - 模型调用测试：对指定 `providerModelId` 发测试请求，校验该供应商模型实例（启用/供应商凭证/协议）可用性，返回结果摘要（弹窗展示成功/失败/延迟/用量）；
  - 网关对话：使用选定网关的 AppKey + 授权路由，按真实 `/v1/**`（或内部等价管线）发起流式对话，记录正常 nm_request_log（可按 source/标记区分）；
  - 调试调用受框架 Settings `nexmux.service.debugEnabled` 与 `debugDailyQuota` 限制（关闭时 403，日配额用尽 429）。
- 调试/测试请求同样经过协议适配、路由执行、熔断/限流、计费核算（DEBUG source 记入用量但可在报表单列；按产品口径）。

## 9. 性能、可靠性与测试

### 9.1 性能目标（初始基线，压测校准）

- 网关自身开销（不含上游）：P50 < 20ms、P95 < 50ms（简单 chat 请求，转发流式首字节路径）；内存快照配置解析 O(1)；每请求分配可控（避免大对象拷贝，流式不整包缓冲）。
- 并发：单实例支持目标并发流式连接（如 500+，可配置/压测验证）；上游连接池与并发限流配置化；队列等待不无限增长。
- 启动/刷新：快照加载/切换原子；不阻塞在途请求；配置快照条件检查 ≤2s；关闭时优雅停机（停止接收、在途请求完成/超时、释放连接/定时器）。

### 9.2 可观测与故障注入

- 关键指标/日志/trace 覆盖：鉴权失败、限流拒单、路由无候选、重试、熔断切换、队列等待/拒绝、首 token、流取消、计费未定价（见 06/07/11）。
- 故障演练：上游超时/429/5xx/断流、DNS/网络故障、数据库不可用/共享限流计数降级、快照非法、客户端中断、大请求体、上下文超限、非法参数。

### 9.3 测试矩阵

- 单元：协议适配（Chat/Responses/Anthropic 互转、流式事件、usage 归一化）、规则匹配（各条件类型/边界/ReDoS 防护）、策略排序（权重/优先级/成本/最快/固定/粘性）、错误分类/重试决策、token 估算、计费公式（成本/售价方案独立解析、Decimal 精度/分档/时段倍率/未定价）。
- 集成：Mock 上游服务（Undici mock/本地 HTTP）覆盖流式 SSE/非流式/错误/超时/取消；Failover/熔断状态转换；并发队列；快照刷新（发布→`snapshotHash` 变化→Gateway 条件拉取/原子生效/失败保留旧）。
- 契约：OpenAI Chat/Responses 兼容性用例（含 tool calls/usage/stream）对照外部客户端 SDK/测试；错误格式兼容；响应头校验。
- 性能/压测：吞吐、P95/P99、连接池、SSE 并发、内存/GC、队列行为；长稳测试。
- 安全：鉴权矩阵（无效/过期/禁用 AppKey、未授权路由、禁用模型）、密钥不落日志测试、SSRF/内网 URL、请求体过大、注入/超长正则。

## 10. 阶段落地

| 阶段 | 模型调用实现 |
| --- | --- |
| 第一阶段（当前） | 无真实 `/v1/**`；Mock 页面 + 客户端调试模拟（DebugActions 模拟 SSE）；协议/字段/页面交互已验证 |
| 第二阶段 | `nm-runtime` 网关管线骨架、ConfigSnapshot Runtime、AppKey 鉴权、模型解析、基础协议适配（OpenAI Chat/Responses 非流式+流式）、Undici 上游、usage 提取、nm_request_log 基础事件；`/v1/models`、健康检查 |
| 第三阶段 | 路由规则/策略全量、Anthropic 等适配、Failover/重试/超时/熔断/限流配额、计费 Decimal、成本快照、流式错误/取消处理、调试通道、Prometheus/日志完整接入 |
| 第四阶段 | ProviderAdapter/RoutingStrategy/Middleware/PricingRule/Observer 插件化，第三方协议适配；意图模型；多模态/工具调用/推理事件完善 |
| 第五阶段 | 多实例 HTTP 网关扩展、性能优化与压测、协议兼容性认证/回归、故障演练、线上灰度/回滚 |

## 11. 关联文档

- [整体架构](./01-overall-architecture.md) · [接口与契约](./04-api-and-interface-design.md) · [扩展与插件](./05-extension-and-plugin-system.md)
- [熔断、限流与配额](./11-circuit-breaker-and-rate-limiting.md) · [安全与权限](./10-security-and-permissions.md) · [监控体系](./06-monitoring-design.md) · [日志与审计](./07-logging-and-audit.md) · [数据采集与聚合](./08-data-collection-and-aggregation.md)
