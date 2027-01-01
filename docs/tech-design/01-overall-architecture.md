# 01 整体架构设计

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（目标生产架构 + 阶段落地路径） |
| 日期 | 2026-12-31 |
| 关联 | [README](./README.md) · [模块与包结构](./03-module-and-package-structure.md) · [接口设计](./04-api-and-interface-design.md) · [数据模型](./02-data-model-and-entity-design.md) · [插件体系](./05-extension-and-plugin-system.md) · [模型调用](./09-model-invocation-design.md) |
| 技术栈 | Comlino（Cordis/Fastify/ApiRegistry/MikroORM）+ Pactor + 指定 Node 运行库（Pino、prom-client、HdrHistogramJS、Cockatiel、Croner、Undici、P-Queue、rate-limiter-flexible、eventsource-parser、systeminformation、decimal.js、Zod） |


> **实现状态（2027-01-01）**：`apps/console` 与 `apps/gateway` 已落地，过渡壳 `apps/shell` 已删除；`apps/console` 默认内嵌 `nm-runtime` 提供完整 `/v1/**`（`embedRuntime: false` 可关闭），`apps/gateway` 仅装配 `nm-runtime` 并通过服务 token 拉取内部快照。登录页使用框架 `comlino.admin.login`（路径 `/login`）与 `comlino.admin.change-password`，默认角色/用户初始化文件为 `apps/console/config/bootstrap/{roles,users}.yaml`。


## 1. 目标与边界

### 1.1 目标

1. 在一个仓库内清晰分层：**领域核心**、**管理面 Console**、**数据面 Runtime Gateway**、**运行壳**，各自可独立演进、独立测试、独立扩展。
2. 管理面配置与数据面执行解耦：配置写入不进入调用热路径，运行时通过不可变快照完成路由、鉴权、限流、熔断与协议转换。
3. 运行时具备生产级治理能力：流式调用、Failover、重试、超时、熔断、限流、配额、并发隔离、可观测、可审计。
4. 插件化可扩展：支持四类插件（供应商含订阅授权、工具/技能/提示词/MCP、监控、中间件）；**插件对外采用函数式契约**——只需单文件 `manifest.yaml`（含 `targets`、由版本化 meta-schema 校验）+ 固定签名的标准函数 + 标准 Schema（JSON Schema 语义、YAML 表达），不依赖 Cordis/Comlino/Nexmux 内部包或必装 SDK；宿主内部仍用 Cordis Component 将插件封装装配（`PluginLoader`/`FunctionPluginAdapter`），统一配置/授权（OAuth/API Key，OAuth 临时状态存共享 DB）/宿主固定资源码/诊断/清理与 `plugin-lock` 摘要校验。v1 聚焦后端能力（工具/提示词技能/MCP/搜索、监控采集、中间件、供应商适配），**不含插件 UI/页面/插槽扩展**（作为 v2 规划）；页面不是单独插件类型；不修改核心。
5. 管理端统一采用 Comlino + Pactor 基础框架，沿用 Cordis 插件/扩展、ApiRegistry、Pactor DSL/Module、资源码与四层鉴权规范；用户/角色/登录日志/操作审计直接复用 Comlino Identity/IAM/Audit/LoginAudit，不在 Nexmux 重复定义。
6. 提供明确的阶段落地路径：第一阶段页面 + Mock → 领域核心与运行时真实化 → 监控/日志/计费 → 插件体系 → 生产化 Console/Gateway 两应用（无 shell 壳）。
7. **默认供应商库插件化、系统初始不预置供应商**：全新安装的 `nm_provider*` 表为空（迁移/启动不 seeding）；市面常用模型供应商定义由官方默认供应商插件 `plugins/providers/default-providers/` 以插件形式提供，**一个插件可包含多个供应商模板（`ProviderTemplate`）与所需适配器**，不按供应商逐个拆插件；用户从模板创建后才产生供应商实例。
8. **常用工具/技能/提示词/MCP 全部插件化、核心包零内置**：搜索、MCP 接入、常用工具、Prompt 技能等均以 tool-skill 类型插件放仓库 `plugins/tools/`（示例：`plugins/tools/web-search/`、`plugins/tools/mcp-connector/`、`plugins/tools/prompt-skills/`，实际官方插件按价值确定），不在 `nm-core`/`nm-console`/`nm-runtime` 等 package 中定义具体实现或配置；核心只保留插件契约、registry、调用入口与通用页面容器。**插件类型仍按扩展机制分为四类，MCP 不是独立类型（是工具/技能类插件的接入协议），搜索是工具插件，PromptSkill 是工具/技能类下的提示词能力形态**；不要按外部服务或单条提示词机械拆包。插件内定义按文件拆分（一工具/一技能/一提示词一文件，配置按能力拆文件，入口只聚合）；停用/移除 `plugins/` 下所有插件后系统仍可正常启动、配置、路由与基础调用，只是对应增强能力为空。
9. **Runtime 完整能力可嵌入双应用**：所有运行时逻辑与功能（`/v1/**` 接口、协议适配、路由/策略、鉴权/限流、计费、遥测、快照、任务、插件 registry 等）全部实现于 `packages/nm-runtime`；`apps/gateway` 只是超轻量的启动/装配壳（组合根+配置+监听，不写业务逻辑）。`nm-runtime` 可同时装配进 `apps/gateway` 与 `apps/console`：不部署 gateway 时，`apps/console` 挂载 runtime 后即可对外提供完整的 `/v1/**` 运行时 API（单应用部署模式），与独立 gateway 部署功能一致。
10. **最小运行依赖：仅数据库**：除数据库外不依赖任何必需的外部服务中间件（无 Redis/MQ/独立 Collector/对象存储要求）；本地开发/单机快速体验使用嵌入式 SQLite 文件（单进程，仅 dev/本地 profile；Comlino 配置守卫拒绝 test/prod 使用 SQLite），多实例/测试/生产使用 MySQL（推荐）或 PostgreSQL（三方言兼容）；限流/配额单实例内存、多实例用数据库 `nm_limit_counter`；实时监控用 Runtime 内存/DB 回退；明细日志本地文件；Prometheus/OTel 为可选外部观测接入，不影响系统独立运行。

### 1.2 非目标（本设计不展开实现）

- 不设计模型训练/微调、Agent 工具编排、内容审核平台等非网关职责；**不内置 MCP 宿主/MCP 工具实现**——MCP 能力通过 `plugins/tools/mcp-*` 插件接入并映射到统一工具/技能注册表。
- 不引入 Bun/独立 RPC 插件宿主；不复制或 fork Comlino/Pactor 源码。
- 不提供多租户计费出账（发票/支付）细节；仅设计配额/计费/用量数据与核算口径。
- 第一阶段（当前）不落业务表、不建迁移、不实现真实 `/v1/**` 网关；这些属于第二至第五阶段。

## 2. 总体架构

### 2.1 逻辑分层

```mermaid
flowchart TB
  subgraph UI["Pactor 管理端（Pactor Module / DSL）"]
    P1[概览 / 路由监控 / 调用日志]
    P2[供应商 / 模型 / 路由 / 网关]
    P3[用户 / 角色 / 日志 / 外观 / 服务设置]
  end

  subgraph CP["管理面 apps/console（Comlino Admin realm；可选内嵌 nm-runtime 对外提供 /v1/**）"]
    CAPI["/api/d/** · ApiRegistry"]
    CAUTH["Comlino Identity / IAM / Resource / Audit"]
    CSVC["nm-console feature services"]
  end

  subgraph CORE["领域核心 nm-core"]
    DOM["领域模型 · 值对象 · 状态码 · 契约"]
    REPO["Repository 接口（MikroORM 实现）"]
    SNAP["Config Snapshot Builder / Snapshot Service"]
    PLUGC["外部插件契约（Provider / Tool / PromptSkill / Monitor / Middleware）；宿主内部扩展点（Strategy / Pricing / Observer / Notifier，内置实现）"]
    BILL["计费 / 用量 / 价格核算（decimal.js）"]
  end

  subgraph DP["数据面 apps/gateway（超轻量壳：仅装配 nm-runtime · /v1/**）"]
    AUTH["AppKey 鉴权 / 配额 / 限流"]
    ROUTE["路由引擎（规则 + 策略）"]
    POLICY["Cockatiel 熔断/重试/超时 + P-Queue 并发队列"]
    PROTO["协议适配（openai/anthropic/...）"]
    UP["Undici 上游请求 + eventsource-parser 流解析"]
    TEL["Telemetry: Pino / prom-client / HdrHistogramJS / live ring"]
    SNAPR["Snapshot Runtime（内存只读）"]
  end

  subgraph DATA["存储与可观测"]
    DB[("SQLite（本地 dev/快速体验，单进程）/ MySQL 或 PostgreSQL（测试/多实例生产）")]
    PROM["Prometheus / OTLP（可选外部观测）"]
    LOGS["Pino JSON stdout → 采集（可选）"]
  end

  UI --> CAPI
  CAPI --> CAUTH
  CAPI --> CSVC
  CSVC --> DOM
  CSVC --> REPO
  CSVC --> BILL
  CSVC --> SNAP
  REPO --> DB
  SNAP -->|从配置表/框架 Settings 构建快照| DB
  SNAPR -->|按 snapshotHash 拉取/条件请求| SNAP
  SNAPR --> ROUTE
  AUTH --> ROUTE
  ROUTE --> POLICY
  POLICY --> PROTO
  PROTO --> UP
  UP --> TEL
  AUTH --> TEL
  TEL --> PROM
  TEL --> LOGS
  TEL -->|observer 事件| DB
  CP -.->|nm-console 与 nm-runtime 不直接 import| DP
```

### 2.2 运行面与壳

| 运行面 | 目标应用（目标态） | 当前阶段 | 职责 | 依赖包 |
| --- | --- | --- | --- | --- |
| 管理面 Console | `apps/console`（Comlino Admin realm） | 当前第一阶段由过渡壳 `apps/shell` 承载 | 页面 DSL/静态资源 hosting、`/api/d/**` 管理 API、登录/IAM/审计（复用框架）、插件中心内置页面（插件 UI/页面/插槽注册为 v2 规划）、调用 Runtime 快照构建；**可选挂载 `nm-runtime`（单应用部署时不部署 gateway，同时对外提供 `/v1/**`/`/metrics`）** | `nm-console`、`nm-core`、可选 `nm-runtime`（`plugin-sdk` 仅开发期可选） |
| 数据面 Gateway | `apps/gateway`（超轻量壳） | 当前第一阶段由过渡壳 `apps/shell` 同时装配（占位） | **仅组合根/启动壳**：加载配置、扩展期望状态与装配 `nm-runtime`、管理监听/进程生命周期；不写业务逻辑（`/v1/**`、路由、协议适配、限流、计费、遥测、插件执行等全部在 `nm-runtime`） | `nm-runtime`、`nm-core` |
| 领域核心 | `packages/nm-core`（库包，无 HTTP/UI） | 当前仅 README 占位 | 实体/仓储接口/服务/领域模型/插件契约/快照/计费/迁移 | `@comlino/*`（类型与基础库） |
| 插件宿主/官方插件/第三方插件 | `packages/nm-core`（插件契约/加载）、`nm-runtime`/`nm-console`（Cordis 适配/插件中心）、`plugins/*/*`、可选 `packages/plugin-sdk` | 未创建 | **外部函数式插件**：`manifest.yaml`（含 `targets`）+ ESM 函数入口 + 标准 Schema（YAML），不依赖 Cordis/Comlino/Nexmux；宿主 `PluginLoader`/`FunctionPluginAdapter` 封装成内部 Cordis Component 注册到内部 registry；`plugins/` 按 providers/tools/monitors/middleware 放官方可选插件（v1 不含页面扩展，v2 规划）；`default-providers` 单插件含多供应商模板/适配器；核心只保留契约/registry/调用入口，不内置具体工具/技能/提示词/MCP/搜索实现；`plugin-sdk` 仅可选开发辅助；插件安装受 plugin-lock 摘要/targets 校验 | `nm-core` 插件契约；插件包无宿主依赖 |

> **目标阶段应用只保留 `apps/console` 与 `apps/gateway`（不设 `apps/shell` 壳）**：`nm-runtime` 是完整、可独立装配的运行时包，可同时挂载在 `apps/gateway` 与 `apps/console`；`apps/gateway` 只是超轻量的启动/装配壳，所有运行时逻辑都在 `packages/nm-runtime`。使用方式有两种：① 分离式（`apps/console` + `apps/gateway` 独立部署/伸缩）；② 单应用内嵌式（只部署 `apps/console`，在同一应用/进程内装配 `nm-runtime`，对外同时提供 `/api/d/**` 与 `/v1/**`，不部署 gateway 功能仍完整）。过渡时业务包代码不搬动，仅替换组合根与配置/入口，随后移除过渡壳；当前阶段禁止在 `apps/shell` 中写业务逻辑。

### 2.3 域边界

| 域 | 所属包 | 核心对象 | 对外暴露 |
| --- | --- | --- | --- |
| Provider | `nm-core` | Provider、ProviderCredential、ProviderModel（供应商模型目录/模型实例） | 仓储/服务、模型目录同步（`nm_provider_model` 即目录）、凭证引用（不返回明文） |
| Model Catalog / Pricing | `nm-core` | ProviderModel 按 `model_family` 聚合的只读 ModelCatalog 视图（无独立 Model/ModelCatalog 表）；PriceBook（COST/SELL 版本化价格方案） | 模型目录聚合查询、跨供应商型号统计；定价解析（PricingResolver） |
| Route | `nm-core` | Route（`config_json` 含直接指向 providerModelId 的成员/规则/售价方案引用/调度等）、RouteVersion | 路由发布快照、路由选项/规则校验；唯一选路层 |
| Access / Gateway | `nm-core` | Client（主数据 + `config_json` 含路由授权/配额/限流规则）、ClientAppKey（独立 Key 数据）、ClientTemplate | 网关鉴权材料、配置快照、策略规则快照（用量窗口不落表） |
| Ops / 观测 | `nm-core` | RequestLog（标量 + usage/cost/trace/meta JSON + detailRef 来源引用）、MetricAggregate、AlertRule/Event；正文明细不落库（FULL 时 Runtime 本地明细日志文件，由独立清理任务按最大归档天数清理） | 查询/聚合/采集入口；明细按来源引用从 Runtime 本地存储按需拉取 |
| Audit / IAM | **Comlino 基础框架**（不在 `nm-core` 重复定义） | Identity/User/Role/Grant/Binding/ResourceCatalog/LoginAudit/Audit | 框架 API/UI；Nexmux 仅注册资源码并调用框架审计服务提交业务事件 |
| Settings | `nm-core` + 框架 Settings | 服务设置/外观设置复用 Comlino 框架 Settings 表与服务；不建自有设置表/配置修订表 | 设置读写（框架）、配置快照构建（内容 hash 标识） |
| Runtime | `nm-runtime` | Gateway pipeline、ProtocolAdapter、StrategyExecutor、PolicyEngine、LiveTelemetry（内存实时统计，MEMORY_FIRST 优先） | `/v1/**`、内部插件 registry、实时内存快照/指标与异步写入 |

## 3. 核心链路

### 3.1 管理面配置写入链路

```text
Pactor 页面
  → 用户交互（action request/util.request）
  → Fastify /api/d/**
  → Comlino 认证（session/principal）→ 资源授权（resource code）→ 数据域校验
  → Zod/JSON Schema 校验
  → nm-console endpoint → feature service
  → nm-core domain service → Repository（MikroORM）→ DB（事务）
  → 通过 Comlino Audit 记录业务事件（actor/action/resource/before/after/diff/requestId）
  → 若影响运行时配置：使配置快照缓存失效（下次构建得到新 snapshotHash）
  → 返回 VO（脱敏）
```

约束：
- 写配置必须在同一事务内更新业务表，并向 Comlino Audit 提交脱敏审计事件；失败整体回滚或可靠补偿。不设 `config_revision` 表/全局修订号。
- 管理面写操作不直接通知 Runtime 进程；写后使内存快照缓存失效，由 Runtime 轮询/条件请求感知 `snapshotHash` 变化并原子切换。
- 删除/停用须做引用校验（如存在关联模型、路由引用、网关授权时给出业务错误），并在确认弹窗展示影响范围。

### 3.2 数据面模型调用链路

```text
客户端（OpenAI/Responses/...）
  → /v1/** HTTP 进入 Fastify（Runtime 壳）
  → 请求上下文初始化：requestId / traceparent / 开始时间 / 客户端 IP / 协议
  → AppKey 鉴权（Authorization / x-api-key）→ 绑定 Client（网关）
  → 读取 Snapshot（本次请求固定使用同一 snapshotHash）
  → 限流 / 配额预检（Client + 规则；单实例 rate-limiter-flexible 内存计数，多实例 DB `nm_limit_counter`）
  → 解析请求模型标识（对外模型 ID / alias）→ 匹配 Route
  → 路由规则匹配（RuleMatcher）+ 策略排序（RoutingStrategy）→ 候选成员序列
  → 并发控制/队列（P-Queue）→ Cockatiel 策略（超时/熔断/重试）
  → 取 Provider 凭证引用 → ProtocolAdapter 构造上游请求（Undici）
  → 上游响应（普通 / SSE）→ eventsource-parser 解码 → 协议转换（流式逐事件）
  → 若失败且允许 Failover：下一候选（记录 RouteDecision / Attempt）
  → 收集 usage / 延迟 / TTFT / 状态 / 错误
  → 计费：PricingSnapshot → decimal.js 计算 cost / billed / margin
  → 异步发布 UsageRow / RequestLog / Observer 事件与指标（写库 Writer 批量写入 `nm_request_log`）
  → 返回响应（附带 x-nexmux-request-id、模型/用量头，流式含 [DONE]）
```

热路径原则：
- **只读内存快照**：配置、路由、规则、Provider 元数据、模型定价在内存中；数据库不在请求热路径。
- **有界与隔离**：上游请求通过 Undici 连接池；Provider/并发有界；P-Queue 控制排队；超时/熔断/重试全部通过 Cockatiel 策略执行。
- **写后异步**：日志/指标/计费记录异步落库与导出，失败不阻塞响应；对丢弃计数可观测。
- **请求级上下文**：携带 requestId/traceId/routeVersionId；任何插件 hook 仅见必要字段，密钥不进入日志/事件/响应。

### 3.3 实时路由监控链路

```text
Runtime 请求完成/失败/切换
  → Runtime LiveTelemetry 内存实时统计（5s 桶/路由实时表/事件环；单实例有效）
  → 异步批量写入中心库 nm_request_log（摘要/usage/cost/trace/detailRef；FULL 时写本地明细文件）
  → prom-client 指标（/metrics 供 Prometheus 抓取/告警；HdrHistogramJS 供内存窗口 P95）
  → 查询侧（Console，按 `nexmux.service.liveMonitorMode` 开关；不使用 Redis）：
      ├─ MEMORY_FIRST（默认，单实例）：`/api/d/route-monitor-live` 优先读 Runtime 内存快照（同进程，或分离部署经 `/api/internal/live/route-monitor` 短超时读取）；
      │    内存不可用/无数据 → 回退查询 `nm_request_log` 最近窗口聚合（source=DATABASE）
      ├─ DATABASE_ONLY（分布式多实例必须）：直接查询 `nm_request_log` 最近 60s 窗口/日期流水聚合并返回
      │    summary/buckets/routes/events/streamRanges
      ├─ 目标：`/api/d/route-monitor/stream`（SSE）周期执行同一查询/读取推送，或 `route-monitor-live` 每 3s 拉取
      └─ 历史区间/日期流水（今天/昨天/日期）→ `nm_request_log` / `nm_metric_aggregate` 查询
  → 页面：实时看板（RPM/成功率/P95 + 60s 趋势）、路由执行状态（含查看规则）、实时流水（胶囊筛选）
```

多实例时：多副本 Gateway 共享中心 MySQL，部署配置必须设 `nexmux.service.liveMonitorMode=DATABASE_ONLY`，Console 直接聚合 `nm_request_log`（最近窗口/日期范围）即可覆盖全部实例数据，不读取单个 Runtime 内存，也不使用 Redis；高负载可加 Console 进程内短 TTL 缓存/只读副本/覆盖索引，详见 [监控体系设计](./06-monitoring-design.md) 与 [数据采集与聚合](./08-data-collection-and-aggregation.md)。

## 4. 配置快照（Config Snapshot）机制

### 4.1 为什么需要快照

- Runtime 热路径不能逐条查表，也不能因 Console/DB 抖动影响调用。
- 配置修改（供应商凭证、模型目录/成本价、售价方案、路由规则、网关限流/配额）需要原子生效、可追溯、可回滚。
- 多实例 Runtime 必须对同一份配置达成一致视图：以**内容寻址的 `snapshotHash`** 作为快照身份，不设 `config_revision` 表/全局修订号。

### 4.2 快照模型（内容 hash 标识）

- 配置快照不持久化为独立业务表：`SnapshotBuilder` 从配置表（`nm_provider`/`nm_provider_model`/`nm_price_book`/`nm_route`/`nm_route_version`/`nm_client`/`nm_client_app_key`/`nm_plugin_instance` 等）与框架 Settings 构建完整快照，并按规范化 JSON 计算 `snapshotHash`（SHA-256）；同内容必得同 hash。
- 无全局递增修订号；每次构建结果包含 `snapshotHash` 与 `generatedAt`：

```ts
interface ConfigSnapshot {
  snapshotHash: string                              // 规范化内容 SHA-256（快照身份/条件请求 ETag）
  generatedAt: string
  providers: Record<string, ProviderSnapshot>       // 含 baseUrl、protocol、advanced 配置（不含明文密钥）
  credentials: Record<string, CredentialRefSnapshot> // 仅引用/元数据，Key 明文不进入快照
  providerModels: Record<string, ProviderModelSnapshot> // 供应商模型实例：modelFamily、默认参数/能力、成本价格方案 code、启用状态（不建逻辑模型层）
  routes: Record<string, RouteSnapshot>             // 成员直接引用 providerModelId、规则/策略、售价方案 code 与成员覆盖
  modelAliases: Record<string, string>              // 对外模型 ID -> routeId/code（不暴露内部供应商模型）
  clients: Record<string, ClientSnapshot>           // 网关配置、授权路由、配额/限流规则、AppKey 摘要
  appKeys: Record<string, AppKeySnapshot>           // appKeyId -> clientId + secret 摘要校验材料
  serviceSettings: ServiceSettingsSnapshot          // 从框架 Settings（nexmux.service.*）读取：超时、币种、精度、Token 显示等
  priceBooks: Record<string, PriceBookSnapshot>     // 按 code 解析出的 ACTIVE 版本：priceDomain、purpose、version、tier、时段倍率、currency
}
```

- Snapshot 中**不包含** Provider 明文 API Key / AppKey Secret 明文；凭证由 `CredentialRef` 指向受控的 SecretStore，在请求时按引用解析（内存缓存加密材料/可解密缓存策略，见 [安全与权限设计](./10-security-and-permissions.md)）。
- 输入校验/引用校验在配置写入与构建快照前完成；若快照构建失败，**不替换旧快照**，保留上一份有效快照并告警。
- 多 Console 实例从同一数据库构建得到同一 `snapshotHash`；Console 可短 TTL 缓存构建结果，配置写成功后使本实例缓存失效（其他实例最迟在 TTL 后一致）。

### 4.3 发布与刷新（Console 提供，Runtime 拉取）

| 步骤 | 管理面（nm-console） | 数据面（nm-runtime） |
| --- | --- | --- |
| 1 | 配置写事务提交 + 框架审计事件 + 标记快照缓存失效 | — |
| 2 | 按需构建快照并校验（引用/结构/价格方案 purpose 等），计算 `snapshotHash` | — |
| 3 | 通过内部接口 `GET /api/internal/config/snapshot`（`internal` access + service 身份/网络策略）提供快照；`ETag` = `snapshotHash`；请求带 `If-None-Match` 且一致时返回 304 | — |
| 4 | — | 定时（默认 2s）或收到失效事件后条件请求快照；hash 未变（304）则保持当前快照 |
| 5 | — | hash 变化：校验/反序列化新快照 → 原子替换 `currentSnapshot`；失败保留旧快照并上报指标/日志 |
| 6 | 诊断接口展示当前构建的 `snapshotHash`/`generatedAt` | 响应头（可选 `x-nexmux-config-hash`）/监控指标/诊断展示已加载 `snapshotHash` |

- **回滚**：不做全局快照回滚。通过业务版本能力回滚（路由 `nm_route_version` 回滚生成新版本、价格方案以新版本重新发布等），随后快照 `snapshotHash` 变化并由 Runtime 切换；框架审计记录原因。
- 配置刷新采用**条件轮询 + 进程内事件通知**（同进程内嵌 runtime 可直接事件唤醒；分离部署默认轮询，不依赖消息中间件）；`snapshotHash` 才是最终一致性依据。平台扩展（Comlino Extension）不热装，配置变更仍通过扩展生命周期重启生效；函数式插件的配置/授权变更按 [05](./05-extension-and-plugin-system.md) 由宿主重建适配器状态，插件代码安装/升级不热替换（需重启/重新加载适配器）。

## 5. 部署拓扑与扩展性

### 5.1 形态

| 环境 | 形态 | 说明 |
| --- | --- | --- |
| 本地开发/原型（dev profile） | 当前第一阶段：单进程过渡壳 `apps/shell`（Vite middleware + Fastify + SQLite 嵌入式数据库/Mock）；目标：`apps/console` + `apps/gateway`（或仅 `apps/console` 内嵌 runtime 单应用） | 本地 dev/原型使用嵌入式 SQLite 文件（当前第一阶段为 SQLite 基线 + Mock，便于调试）；Comlino 配置守卫拒绝 test/prod profile 使用 SQLite，测试/生产使用 MySQL 或 PostgreSQL |
| 快速拉起（本地/单机体验，非生产） | `apps/console` 单进程（内嵌 `nm-runtime`）+ SQLite 文件数据库（dev profile） | 一条命令/单进程即可启动完整管理面 + 运行时 API，便于本地体验/自测；SQLite 仅适合单进程且被 Comlino test/prod 守卫拒绝；**切换到 MySQL/PostgreSQL 不是改配置即可**：需要新建数据库、执行三方言迁移（`comlino db migrate`）并在需要时用独立数据迁移工具导入 SQLite 数据，随后切换连接配置并验证 |
| 单应用（runtime 内嵌） | `apps/console` 单副本（内嵌 `nm-runtime`，不部署 `apps/gateway`）+ MySQL 或 PostgreSQL（生产/测试必须；SQLite 仅限本地 dev 体验） | 同一应用/进程对外提供管理 API/页面与完整运行时 API `/v1/**`、`/metrics`；所有运行逻辑仍来自 `nm-runtime`；适合单节点/小规模/自托管部署；内存实时监控可用 `MEMORY_FIRST` |
| 生产最小部署 | `console` 1~N 副本 + `gateway` 1~N 副本 + MySQL（推荐）或 PostgreSQL | 正式/测试环境数据库统一使用 MySQL 或 PostgreSQL（三方言迁移一致）；SQLite 不用于 test/prod；管理面无状态（session 存共享存储），网关无状态（配置快照内存，指标/日志外发） |
| 多实例网关 | 多 gateway 副本 + 共享 MySQL 或 PostgreSQL（无外部中间件） | 限流/配额多实例用数据库 `nm_limit_counter` 原子计数（单实例内存）；配置快照按 `snapshotHash` 条件拉取刷新；设置 `liveMonitorMode=DATABASE_ONLY`，实时监控/流水由 Console 直接查询共享 `nm_request_log` 聚合（进程内短 TTL 缓存/只读副本可选） |

### 5.2 职责与状态

- **Console 无业务热状态**：用户会话/权限由 Comlino IAM 与数据库/共享 session 支持；配置只读或写库。
- **Gateway 有内存态**：`ConfigSnapshot`、限流窗口（单实例内存；多实例由数据库 `nm_limit_counter`）、熔断器状态、P-Queue、Live ring、Prometheus registry。
- **Gateway 启动/关闭**：启动必须成功加载至少一个有效快照（或加载失败快速失败）；`SIGTERM` 停止接收新请求、等待在途请求完成、关闭 Undici agent/定时器；Croner 任务停止。
- **健康检查**：`/healthz`（进程存活）与 `/readyz`（快照已加载、数据库连接/依赖状态）；`/metrics` 暴露 Prometheus（可选观测）；均通过宿主系统路由声明注册（禁止裸 Fastify 路由），仅内网/服务身份可访问。

### 5.3 反向代理与网络边界

`Client` → LB/Ingress → Gateway（仅公开 `/v1/**`；`/metrics`、`/api/internal/**` 仅内网）→ 上游 Provider。Console 与 Gateway 的管理流量分离，Console 的 `/api/d/**`、`/api/internal/**` 不对公网暴露；内部接口使用 `internal` access（service 身份 + 资源码 + 网络策略），内部认证/网络策略由部署侧承担。`apps/console` 单应用内嵌 runtime 时同样只在外部暴露 `/v1/**`（及按需 `/metrics` 内网），管理/内部 API 不对外。SSE 流式需要关闭代理缓冲、放宽读超时并与网关超时策略对齐。

## 6. 可靠性与故障隔离

| 故障 | 影响 | 处理 |
| --- | --- | --- |
| Console 不可用 | 配置不可修改、管理查询不可用 | Gateway 继续以内存快照提供服务；已发布配置不丢失 |
| DB 不可用 | 管理写/读失败，日志异步落库积压 | Gateway 热路径不依赖 DB；Observer 有界队列，超限丢弃并计数 `observer_dropped_total`；恢复后可重放/补偿 |
| 上游 Provider 故障/限流 | 该模型/供应商调用失败或延迟升高 | Cockatiel 熔断/超时/重试（仅可重试场景）+ 路由 Failover 下一候选；`429/5xx` 返回 OpenAI 兼容错误；指标/告警 |
| 数据库/共享计数不可用 | 管理面写/读、多实例共享限流配额、日志落库受影响 | 单机 Gateway 热路径不依赖 DB（配置快照内存）；多实例限流降级为本地计数（策略 fail-open/fail-closed）并告警；日志/事件队列缓冲/重试与本地明细文件继续；恢复后补偿 |
| 插件异常/超时 | 可能拖慢/污染请求 | Hook 分阶段超时 + 隔离 + 熔断/禁用（连续失败）；Observer 异步有界队列；插件失败不改变核心鉴权/计费 |
| 配置快照更新失败 | 新配置不生效 | 保留旧快照并通过指标/日志/诊断告警；已发布配置不丢失；不影响在途/新请求 |
| 流式响应中断 | 客户端收到不完整流/错误事件 | 记录 unfinished/cancelled 与用量（已产生部分），释放上游连接与并发名额；不允许首 token 后重试/切换 |

## 7. 关键架构决策（ADR 摘要）

| 决策 | 选择 | 理由 | 代价/约束 |
| --- | --- | --- | --- |
| 演进形态 | 模块化单体 + Console/Gateway 应用（方案 A，目标不设 shell 壳）；`nm-runtime` 可嵌入两个应用 | 当前团队规模与阶段匹配；管理面与数据面边界清晰；可分离部署也可 console 单应用内嵌 runtime（无 gateway 也能完整提供 `/v1/**`） | 需严格包边界与快照一致性；`nm-runtime` 不得依赖 `nm-console`/应用壳；当前过渡 `apps/shell` 仅用于第一阶段并在目标阶段移除 |
| 运行时装配 | `nm-runtime` 包含全部运行时逻辑，作为可装配组件/preset 同时支持 `apps/gateway`（独立数据面）与 `apps/console`（单应用内嵌）；`apps/gateway` 仅超轻量启动/组合壳 | 业务能力不散落在应用壳；一套运行时实现/测试覆盖两种部署形态；Console 不部署 gateway 时可对外完整提供运行时 API | 应用需支持按配置选择是否装配 runtime；内嵌模式快照源/生命周期需与 Console 进程协调（进程内快照源或内部接口） |
| 配置一致性 | 版本化不可变快照 + `snapshotHash` 条件轮询/事件 | 热路径零 DB 查询；原子切换；不设 `config_revision` 表，避免全局修订号与并发写编号瓶颈 | 需要确定性 SnapshotBuilder、缓存失效与差异诊断能力 |
| 前后端边界 | Pactor 页面 DSL + 管理 API；Runtime 独立 `/v1/**` | 遵循基础框架；管理页面与运行时隔离 | 两套 API 契约需分别维护与测试 |
| 插件模型 | 对外函数式插件契约（单文件 `manifest.yaml`（含 `targets`，版本化 meta-schema 校验）+ 标准函数 + 标准 Schema（YAML））；宿主内部用 Cordis Component 适配包装并注册内部 registry；插件安装受 `config/plugins.lock.yaml` 摘要/targets 校验 | 插件零宿主依赖、易开发/测试/独立分发；宿主继续复用 Cordis 生命周期/清理/配置授权/诊断；核心零内置可选能力；v1 仅后端能力、无插件 UI | 插件为受信进程内代码（非沙箱），需宿主校验/超时/熔断/审计；适配层需维护 Schema 与函数契约版本；多节点插件版本需按 lock 保持一致 |
| 默认供应商库 | 系统初始不预置任何供应商；`plugins/providers/default-providers/` 插件内聚合多个常用供应商模板（`ProviderTemplate`）与所需 `ProviderAdapter`，用户按需从模板创建 `nm_provider` 实例 | 初始数据干净；模板随插件可版本化/停用/升级；一个插件多供应商避免插件碎片化 | 模板不落库，仅插件注册表；模板 code 需全局唯一与命名空间约束；插件停用时已建实例保留但不可用需诊断 |
| 工具/技能/提示词/MCP | 核心包不内置具体实现；全部以 tool-skill 类型函数式插件放 `plugins/tools/*`（搜索、MCP 接入、Prompt 技能、常用工具等），`manifest.yaml` + 标准函数 + 标准 Schema（YAML），通过 `Tool`/`PromptSkill` registry 注册；**MCP/PromptSkill/搜索均不是独立插件类型**；插件内一工具/技能/提示词一文件、配置拆文件、入口只聚合 | 核心保持稳定最小；插件零宿主/Cordis/Comlino 依赖，易开发/单测/替换；移除插件不影响系统运行，灵活性强；避免类型膨胀与插件碎片化 | 需要宿主 PluginLoader/FunctionPluginAdapter、配置/授权、发现与诊断机制；插件受信进程内非沙箱；插件内定义需按最小模块原则拆分避免大文件；MCP 外部连接需统一超时/清理/安全约束 |
| 可观测 | Pino + prom-client + HdrHistogramJS + OTel trace 兼容 | 指定选型；日志/指标/实时直方图覆盖 | 指标标签基数治理要求高 |
| 治理库 | Cockatiel + P-Queue + rate-limiter-flexible（仅单实例内存限流；多实例用数据库 `nm_limit_counter`） | 分治：韧性策略/排队/限流配额 | 多库组合需统一抽象与测试；多实例不依赖进程内 limiter |
| 模型目录与选路 | 不建逻辑模型/ModelCatalog 表；`nm_provider_model` 即供应商模型目录，按 `model_family` 聚合为只读目录视图；路由成员直接引用 `providerModelId` | 选路只有路由一层，避免路由与逻辑模型两级选路重复；供应商目录与可调用实例一致 | 跨供应商同型号统一展示/默认参数靠 `model_family` 约定与模板，不保存全局主数据 |
| 定价模型 | `nm_price_book` 含 `price_domain`（当前 `MODEL_GATEWAY`）+ `purpose`（COST/SELL）；成本价属 `nm_provider_model`（引用 `MODEL_GATEWAY/COST` + `cost_rate`），售价属路由/成员（引用 `MODEL_GATEWAY/SELL`）；价格方案版本化 | 保留供应商真实成本差异；统一对外售价通过共享 SELL 方案实现，不强制挂逻辑模型；历史按请求快照可追溯 | 需要维护价格方案版本与激活流程，改价触发快照重建 |
| 数据存储 | 本地开发/单机快速体验：嵌入式 SQLite 文件（dev profile）；测试/多实例/生产：MySQL（推荐）或 PostgreSQL（MikroORM 三方言迁移） | 单进程 SQLite 零外部依赖、快速拉起；多实例使用 MySQL/PostgreSQL 承载共享与容量要求；三方言与 Comlino 规范保持一致 | 三方言 SQL/JSON/索引长度/时间类型差异需测试覆盖；SQLite 仅单进程且被 test/prod 守卫拒绝；不用 Redis 等中间件 |
| 运行依赖 | 仅数据库（本地 SQLite 快速体验 / 测试与生产 MySQL 或 PostgreSQL）；无必需外部中间件 | 降低部署/运维/启动成本；本地单进程 SQLite 一条命令可跑；多实例仅扩数据库 | SQLite 仅单进程且仅 dev/本地；多实例共享限流/配额需使用 DB 计数表；不依赖 Redis/MQ/独立 Collector |

## 8. 阶段落地路径与验收

| 阶段 | 关键交付 | 退出门禁 |
| --- | --- | --- |
| 第一阶段（当前） | 页面 + mock `/api/d/**`，过渡壳 `apps/shell`（不属于目标结构），mock 契约测试 | `pnpm typecheck`、`pnpm test`、页面契约测试通过；Mock 数据与产品功能文档一致 |
| 第二阶段 | `nm-core` 实体/仓储/三方言迁移；`nm-console` 接 DB + 复用 Comlino IAM/Audit/LoginAudit；`nm-runtime` `/v1/**` + snapshot + 协议适配 + 路由引擎；`nm-core` 插件契约/标准 Schema 基础类型 | `/v1/chat/completions` 非流式/流式闭环；配置发布/回滚/快照刷新通过；SQLite(本地 dev)/MySQL/PostgreSQL 三方言迁移测试通过（live MySQL/PostgreSQL 未跑需标注 skipped/unverified）；框架 IAM/Audit 页面接通 |
| 第三阶段 | RequestLog（含 trace/cost/meta JSON 与明细来源引用）落库；FULL 时 Runtime 本地明细日志文件落盘与独立 `detail-log-cleanup` 清理任务（最大归档天数设置）；`nm_plugin_instance` 配置/授权状态；prom-client/HdrHistogram；实时看板；计费 Decimal；Croner 清理/聚合；函数式插件宿主（PluginLoader/FunctionPluginAdapter）与首批官方插件（含 `default-providers`：一个插件多供应商模板/适配器；`plugins/tools/*` 搜索/MCP/提示词/工具插件） | 每次调用可追溯；实时看板与历史区间一致；成本对账测试；初始无供应商、启用 default-providers 后模板列表可用/从模板创建供应商成功；示例插件（隐私搜索/脱敏中间件/监控）安装→配置/授权→READY 验收 |
| 第四阶段 | 全类型插件（供应商含订阅授权、工具/技能/提示词、MCP、监控、中间件）完整生命周期；`plugins/` 官方插件集（默认供应商、搜索、MCP、Prompt 技能等）；设置表单/授权（API Key/OAuth）/插件中心/诊断；NPM/Git 安装与 plugin-lock 校验；插件 UI/页面/插槽扩展留待 v2（不在本阶段 v1 验收） | 四类后端能力插件各经示例验收（v1 不含插件 UI；页面/插槽留待 v2）；工具/技能/提示词/MCP 均来自插件；**清空 `plugins/` 核心仍可启动/配置/基础调用**；配置/授权/回滚/卸载可用；hook/工具超时/错误/隔离测试；插件失败不影响核心链路 |
| 第五阶段 | 落地 `apps/console` + `apps/gateway` 应用（移除过渡 `apps/shell`）；验证 console 单应用内嵌 runtime（不部署 gateway）完整提供 `/v1/**`；多实例共享限流/监控查询优化；性能压测/故障演练；签名/lock 校验；插件 UI/页面扩展（v2）可选规划 | 分离式与 console-only 单应用两种部署均通过同一套 `/v1/**` 契约/集成测试；`apps/gateway` 仅组合壳无业务逻辑；多实例一致性测试；压测基线满足目标（见 [模型调用方案](./09-model-invocation-design.md)），故障演练通过 |

## 9. 关联文档

- [数据模型与数据库实体设计](./02-data-model-and-entity-design.md)
- [模块划分与包结构](./03-module-and-package-structure.md)
- [接口与契约设计](./04-api-and-interface-design.md)
- [扩展体系与插件体系设计](./05-extension-and-plugin-system.md)
- [监控体系设计](./06-monitoring-design.md) · [日志与审计体系设计](./07-logging-and-audit.md) · [数据采集与聚合设计](./08-data-collection-and-aggregation.md)
- [模型调用技术方案](./09-model-invocation-design.md) · [安全与权限设计](./10-security-and-permissions.md) · [熔断、限流与配额设计](./11-circuit-breaker-and-rate-limiting.md)
- [开发规范与质量门禁](./12-development-standards.md)
