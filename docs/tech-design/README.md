# Nexmux 技术实现方案文档集

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（目标生产架构 + 阶段落地路径） |
| 日期 | 2026-12-31 |
| 输入 | [产品功能文档](../product-features.md)、[重构方案设计](../refactor-design.md)、[功能补充设计](../functional-supplement-design.md) |
| 适用范围 | 目标生产架构（`nm-core` / `nm-console` / `nm-runtime` / Comlino + Pactor）及从当前第一阶段 Mock 架构的演进 |
| 基础框架 | Comlino（后端）+ Pactor（前端），遵循仓库 `AGENTS.md`、`comlino/skills`、`pactor/skills` 规范 |

## 1. 文档索引

本次设计按主题拆分，每份文档独立维护，不合并为单文件。

| 序号 | 文档 | 主题 | 主要内容 |
| --- | --- | --- | --- |
| 01 | [整体架构设计](./01-overall-architecture.md) | 架构与技术方案 | 运行面划分、`nm-core` / `nm-console` / `nm-runtime` / `apps/*` 关系、配置快照与发布、部署拓扑、核心链路、故障隔离、阶段演进 |
| 02 | [数据模型与数据库实体设计](./02-data-model-and-entity-design.md) | 数据结构与实体 | 务实建模原则（表数量可控/单表不过宽）、15 张业务表清单（含多实例共享限流计数 `nm_limit_counter`）与 `nm_price_book` 关联/使用说明（`nm_provider_model` 即供应商模型目录、按 `model_family` 的只读 ModelCatalog、`nm_price_book`（`price_domain` + COST/SELL 价格方案）、路由内成员直连 `providerModelId`、客户端主数据+配置+Key、请求日志聚合 JSON + `detail_ref_json` 明细来源引用、正文明细不落库（Runtime 本地明细日志）、框架 Settings 复用；平台全局表继承全局基类、业务命名主键/`varchar(32)`/2 的幂长度等 Comlino 库表规范；含 `nm_plugin_instance`）、合并后的字段/索引/状态机、JSON 结构、SQLite/MySQL/PostgreSQL 三方言迁移；登录日志/操作审计/用户角色权限/设置复用 Comlino 基础框架不建表 |
| 03 | [模块划分与包结构](./03-module-and-package-structure.md) | 模块与包结构 | workspace 布局、feature-first 目录、各包职责与依赖方向、`nm-runtime` 双挂载（gateway 超轻量壳 / console 单应用内嵌 runtime）、函数式插件宿主与可选 `plugin-sdk` 开发辅助、模块边界与导入规则、构建产物 |
| 04 | [接口与契约设计](./04-api-and-interface-design.md) | 接口设计 | 管理面 `/api/d/**`、内部接口 `/api/internal/**` 与数据面 `/v1/**`、统一响应/错误码、DTO 与 Zod Schema、分页/幂等/并发控制、SSE 流式协议、插件配置/授权/工具接口、OpenAPI 与页面契约 |
| 05 | [扩展体系与插件体系设计](./05-extension-and-plugin-system.md) | 扩展与插件 | 对外**函数式插件契约**：单文件 `manifest.yaml`（含 `targets`、由版本化 meta-schema 校验）+ ESM 标准函数 `(input,ctx)=>output` + 标准 Schema（JSON Schema 语义、YAML 表达），插件零宿主/Cordis/Comlino/SDK 依赖；宿主内部 `FunctionPluginAdapter` 以 Cordis Component 封装并注册内部 registry；四类后端能力（供应商/工具技能/监控/中间件；MCP/搜索/PromptSkill 不是独立类型）；核心包零内置可选能力、移除插件不影响运行；初始不预置供应商、`default-providers` 单插件多供应商模板/适配器；setup 配置与 OAuth/API Key 授权（OAuth 临时状态存共享 DB）、插件中心、诊断、plugin-lock 校验；本地/NPM/Git/tgz 安装；插件 UI/页面扩展（v2 规划，不在 v1 契约内） |
| 06 | [监控体系设计](./06-monitoring-design.md) | 监控设计 | 指标体系（prom-client + HdrHistogramJS）、Trace、实时路由监控、Prometheus 拉取、看板查询、告警与健康检查 |
| 07 | [日志与审计体系设计](./07-logging-and-audit.md) | 日志体系 | Pino 结构化日志、HTTP 访问日志、模型调用日志（`nm_request_log` 标量 + trace/cost/meta JSON + `detail_ref_json` 来源引用；明细正文 FULL 时落 Runtime 本地明细日志文件，按 `detailLogRetentionDays` 由独立任务 `detail-log-cleanup` 清理）；登录日志/操作审计复用 Comlino LoginAudit/Audit（Nexmux 不建表不写接口）；脱敏与留存 |
| 08 | [数据采集与聚合设计](./08-data-collection-and-aggregation.md) | 数据采集 | Observer 采集链路、用量/费用核算、实时窗口与滚动聚合、Croner 定时任务（`retention-cleanup` 与独立 `detail-log-cleanup`）、多实例聚合、对账与清理、本地明细日志容量与最大归档天数 |
| 09 | [模型调用技术方案](./09-model-invocation-design.md) | 专项技术实现 | `/v1/**` 调用管线、协议适配与 IR、流式 SSE（eventsource-parser）、路由执行、Failover/重试/超时、Token 用量与错误模型 |
| 10 | [安全与权限设计](./10-security-and-permissions.md) | 专项技术实现 | Comlino IAM/Resource/Audit、页面/API 四层鉴权、AppKey 与凭证加密、运行时安全、脱敏与合规、威胁模型 |
| 11 | [熔断、限流与配额设计](./11-circuit-breaker-and-rate-limiting.md) | 专项技术实现 | Cockatiel 熔断/重试/隔离、Undici 连接池与超时、单实例 rate-limiter-flexible 内存限流、多实例数据库 `nm_limit_counter` 计数与配额、P-Queue 并发队列、策略优先级、多实例一致性、观测与测试 |
| 12 | [开发规范与质量门禁](./12-development-standards.md) | 开发规范 | 务实建模与基础框架复用边界、Comlino/Pactor 规范落地、目录与命名、后端/前端/函数式插件规范、测试体系、迁移规范、质量门禁与交付检查清单 |

> 运维与发布：生产部署形态、环境变量、备份/迁移、插件 lock 分发、监控告警、发布门禁与回滚见[发布门禁与运维手册](../operations/release-and-runbook.md)；第三阶段验证证据见[验收报告](../reports/2027-01-02-phase3-acceptance.md)与[压测报告](../reports/2027-01-02-phase3-load-test.md)。

## 2. 推荐阅读顺序

1. 先读 [整体架构设计](./01-overall-architecture.md) 了解运行面、包边界与配置快照机制。
2. 再读 [模块划分与包结构](./03-module-and-package-structure.md) 与 [数据模型与数据库实体设计](./02-data-model-and-entity-design.md)。
3. 接口与扩展相关： [接口与契约设计](./04-api-and-interface-design.md)、[扩展体系与插件体系设计](./05-extension-and-plugin-system.md)。
4. 运行时专项： [模型调用技术方案](./09-model-invocation-design.md)、[熔断、限流与配额设计](./11-circuit-breaker-and-rate-limiting.md)、[安全与权限设计](./10-security-and-permissions.md)。
5. 可观测与数据： [监控体系设计](./06-monitoring-design.md)、[日志与审计体系设计](./07-logging-and-audit.md)、[数据采集与聚合设计](./08-data-collection-and-aggregation.md)。
6. 落地执行前阅读 [开发规范与质量门禁](./12-development-standards.md)。

## 3. 技术基线与约束

### 3.1 框架与语言基线

| 层面 | 选型 | 说明 |
| --- | --- | --- |
| 语言/运行时 | TypeScript strict ESM、Node 22 LTS、pnpm workspace | 仓库统一基线；相对导入带 `.js` |
| 后端框架 | Comlino（Cordis + Fastify + ApiRegistry + MikroORM） | `@comlino/*` 以发布版本接入，不拷贝/fork 框架源码 |
| 前端框架 | Pactor（页面 DSL + Module + Navigation） | 页面 YAML 仅服务端保存；目标管理端由 `apps/console` 承载（当前第一阶段暂由过渡壳 `apps/shell` 承载，目标不保留 shell） |
| 数据库 | 本地开发/单机快速体验：嵌入式 SQLite 文件（单进程，仅 dev/本地 profile）；多实例/测试/生产：MySQL（推荐）或 PostgreSQL | MikroORM 实体 + `migrations/{sqlite,mysql,postgresql}` 三方言（Comlino 方言铁律，业务扩展迁移经 `cm_extension_migration` 执行）；SQLite 被 Comlino 的 test/prod 配置守卫拒绝；**除数据库外无必需中间件**（不依赖 Redis/MQ/独立 Collector） |
| 扩展交付 | 平台扩展：Comlino Extension（`extension.yaml` + lock；`nm-console` target `admin`，`nm-runtime` targets `admin`/`standalone`）；可选能力插件：函数式插件包（`manifest.yaml` + 标准函数 + 标准 Schema（YAML）） | 平台扩展走 `validate → pack → install → plan → apply → migrate → restart`；插件由宿主 PluginManager 安装（本地目录/NPM/Git/tgz）并受 `config/plugins.lock.yaml` 摘要/targets 校验，宿主 `FunctionPluginAdapter` 内部包装为 Cordis Component；插件不依赖 Cordis/Comlino/Nexmux/SDK，可直接 Node 运行/单测；支持 setup 配置与 OAuth/API Key 授权；v1 不含插件 UI |
| 校验 | Zod（宿主 API/DTO/配置）；标准 Schema（JSON Schema 语义、YAML 表达，用于插件 manifest/入出参/配置） | 管理 API 请求用 Comlino ApiRegistry 的 JSON Schema + 服务层 Zod；插件侧不强制 Zod，宿主按标准 Schema 校验；不要求 `.json` schema 文件 |

### 3.2 用户指定的运行库选型

| 序号 | 组件 | npm 包 | 用途 | 使用位置 |
| --- | --- | --- | --- | --- |
| 1 | Cordis | `cordis` | 插件管理、依赖注入、生命周期、事件机制 | 所有组件/扩展 |
| 2 | Pino | `pino` | 高性能结构化日志、异常日志、请求日志 | `nm-console`、`nm-runtime`、`apps/console`、`apps/gateway`（当前过渡期含 `apps/shell`） |
| 3 | Prometheus Client | `prom-client` | 请求量、并发数、延迟、Token 等指标采集 | `nm-runtime`、`nm-console` |
| 4 | HdrHistogramJS | `hdr-histogram-js` | 高精度 P50/P95/P99 与直方图聚合（实时路由看板、滚动窗口） | `nm-runtime` 实时指标 |
| 5 | Cockatiel | `cockatiel` | 熔断、重试、超时、并发隔离、故障恢复 | `nm-runtime` 上游调用策略 |
| 6 | Croner | `croner` | 定时调度、健康探测、指标聚合、数据清理、告警评估 | `nm-runtime` / 后台任务 |
| 7 | Undici | `undici` | HTTP 请求、连接池、流式响应、网络诊断 | Provider 上游调用 |
| 8 | P-Queue | `p-queue` | 异步任务队列、并发控制、优先级管理 | 网关并发/排队控制 |
| 9 | Rate Limiter Flexible | `rate-limiter-flexible` | 单实例进程内限流（RateLimiterMemory）；多实例限流/配额改用数据库 `nm_limit_counter` 原子计数 | 网关单实例限流；多实例 DB 计数 |
| 10 | EventSource Parser | `eventsource-parser` | SSE 流式响应解析、模型输出事件提取 | 上游/下游流式协议 |
| 11 | Systeminformation | `systeminformation` | CPU、内存、网络、系统运行状态 | 可选：节点/运行时指标 |
| 12 | Decimal.js | `decimal.js` | 高精度成本计算、费用核算 | 计费与用量聚合 |
| 13 | Zod | `zod` | 配置校验、数据结构校验（宿主内部可用） | API/DTO/配置；插件描述/入出参使用标准 Schema（JSON Schema 语义、YAML 表达），插件无需依赖 Zod |

### 3.3 必须遵守的红线

- **依赖方向**：`apps/* → nm-console / nm-runtime → nm-core → @comlino/*`；`nm-console` 与 `nm-runtime` 互不依赖、禁止互相 import。
- **热路径不查管理库**：`/v1/**` 请求只读内存快照，不逐条查询配置业务表；配置修改后使快照缓存失效，Runtime 按内容 hash `snapshotHash` 条件拉取并原子切换。
- **后端统一走 ApiRegistry**：禁止裸 Fastify 路由；端点显式声明 `access`、`schema`、资源码，一文件一路由。
- **凭证与密钥安全**：Provider 密钥与 AppKey Secret 不落日志、不明文返回；控制台只显示一次或掩码。
- **权限四层校验**：API 请求鉴权 → 页面鉴权 → 节点过滤 → 菜单过滤，后者不能替代前者；默认拒绝。
- **插件受信但受约束**：插件对外是 `manifest.yaml` + 标准函数 + 标准 Schema（YAML，零宿主依赖），宿主内部用 Cordis Component 适配封装；不得绕过鉴权、计费与日志；插件不 import Cordis/Comlino/Nexmux；插件为受信进程内代码非沙箱。
- **先设计后开发**：遵循仓库 `AGENTS.md` 与 Comlino/Pactor 技能规范；新能力按 Cordis Component/Extension 开发，不把业务堆进 `apps/console`、`apps/gateway` 或当前过渡壳 `apps/shell`。

## 4. 插件目录与基础框架复用（要点）

- **插件目录**：仓库根 `plugins/` 放官方可选插件（独立扩展包，不编入核心 package），按类型分目录：`providers/`（供应商，含订阅/OAuth 授权）、`tools/`（工具/技能/提示词/MCP 功能）、`monitors/`、`middleware/`；第三方插件可放外部仓库，以 NPM/Git 安装。**默认供应商库**为 `plugins/providers/default-providers/`：一个插件内封装多个常用模型供应商模板（`ProviderTemplate`）与所需适配器，不按供应商逐个建插件；系统初始化不预置任何供应商，模板由插件注册表提供，用户从模板创建供应商实例。
- **可选能力零内置**：常用工具、Prompt 技能/提示词、搜索、MCP 接入等均以函数式插件提供（`plugins/tools/<name>/`：`manifest.yaml` + 标准函数 + Schema；示例：`web-search`/`privacy-search`/`mcp-connector`/`prompt-skills`，实际清单按价值确定）；核心 `nm-core`/`nm-console`/`nm-runtime` 只保留插件契约/宿主适配、registry、调用入口与页面容器；插件内定义/配置按文件拆分、`manifest.yaml`/`index.js` 只做声明/导出。插件类型仍为四类，**MCP/PromptSkill/搜索都不是独立插件类型**；停用/移除 `plugins/` 全部插件后系统仍可启动、配置、路由与基础调用，仅增强能力目录为空。
- **四类插件（v1 仅后端能力）**：不同插件类型有各自的接口/执行机制（供应商适配与订阅授权、工具/技能、监控采集、中间件拦截），但共用统一的外部函数式插件契约（`manifest.yaml` + 标准函数 + 标准 Schema（YAML））、宿主 Cordis 适配封装、内部 registry、宿主固定资源码、诊断与配置/授权状态机制；**页面不是独立插件类型，v1 不包含插件 UI/页面/插槽扩展**，留作 v2 规划。
- **安装后设置/授权**：需要初始化的插件声明 `setup` 字段与 `auth`（API Key/校验、OAuth2 点击授权/设备码/自定义）；状态与加密凭据引用于 `nm_plugin_instance`，OAuth state/PKCE 临时状态存 `auth_json.pendingAuth`（一次性、TTL、共享 DB），Console 插件中心渲染设置表单与授权按钮，未 READY 前不启用运行时能力。
- **基础框架复用**：用户、角色/权限、登录日志、操作审计复用 Comlino IAM/Identity/Audit/LoginAudit；服务设置/外观设置复用框架 Settings（不建独立表）；不重复建表/接口/页面后端。
- **建模要点**：不设逻辑模型/ModelCatalog 表——`nm_provider_model` 即供应商模型目录条目（模型实例），ModelCatalog 是按 `model_family` 聚合的只读视图；路由成员直接引用 `providerModelId`（成员内聚 `nm_route.config_json`，成员级可覆盖售价方案）；成本价属 `nm_provider_model`（引用 `MODEL_GATEWAY/COST` `nm_price_book`+`cost_rate`），售价属路由/成员（引用 `MODEL_GATEWAY/SELL` `nm_price_book`），价格方案版本化；客户端分主数据+`config_json`（路由授权/配额/限流规则）+独立 `nm_client_app_key`；配额窗口不落表（单实例内存/多实例 `nm_limit_counter` 计数，非配置/历史快照表）；不设 `config_revision` 表，快照以 `snapshotHash` 标识；请求正文明细不落库（Runtime 本地明细日志 + `detail_ref_json` 来源引用）；总表数 15。

## 5. 当前阶段到目标架构的演进

| 阶段 | 当前/目标 | 内容 | 关联文档 |
| --- | --- | --- | --- |
| 第一阶段（当前） | 页面端原型 + 全量 Mock | 过渡壳 `apps/shell` 同时集成 `nm-console`（过渡期方案，目标移除）；所有页面通过 `/api/d/**` 读取内存 `MockStore`；`nm-core`/`nm-runtime` 仅占位；无业务表/迁移 | 全部文档的“阶段落地”小节 |
| 第二阶段 | 领域核心与运行时真实化 | `nm-core` 实体/仓储/服务/迁移；`nm-console` 接真实数据库与 IAM；`nm-runtime` 实现 `/v1/**`、协议适配、路由引擎、配置快照 | 01 / 02 / 03 / 04 / 09 / 10 / 11 |
| 第三阶段 | 监控、日志与计费完善 | 请求日志/尝试/决策/计费落库；Prometheus/实时看板；成本核算；告警；清理任务 | 06 / 07 / 08 / 11 |
| 第四阶段 | 插件体系落地 | 函数式插件宿主（`PluginLoader`/`FunctionPluginAdapter`/内部 registry）与 `plugins/` 官方插件（默认供应商/搜索/MCP/Prompt 技能等）；四类后端能力插件；setup 配置与 OAuth/API Key 授权、插件中心；本地/NPM/Git/tgz 安装与 plugin-lock；诊断与配置注入；移除全部插件核心仍可运行；插件无宿主/Cordis/Comlino 依赖；插件 UI/页面扩展留待 v2 | 05 / 03 / 04 / 12 |
| 第五阶段 | 生产化与多形态应用 | 落地 `apps/console` 与 `apps/gateway` 应用（移除过渡 `apps/shell`，不设 shell 壳）；`nm-runtime` 同时支持 gateway 独立数据面与 console 单应用内嵌（不部署 gateway 也可提供 `/v1/**`）；多实例无状态扩展；共享限流/配额存储；性能压测与故障演练 | 01 / 03 / 06 / 11 / 12 |


## 6. 核心术语

| 术语 | 含义 |
| --- | --- |
| Console（管理面） | 管理控制台与 `/api/d/**` 管理 API，基于 Comlino Admin realm，负责配置、权限、审计、观测查询 |
| Runtime / Gateway（数据面） | 对外 `/v1/**` 模型网关；读取配置快照，执行鉴权/路由/限流/熔断/协议适配/计费采集 |
| Snapshot（配置快照） | `nm-core` 从配置表与框架 Settings 生成的不可变配置视图（供应商、供应商模型、价格方案、路由、网关、策略、密钥引用等），以内容 hash `snapshotHash` 标识 |
| Console / Gateway 两应用（目标） | 目标应用：`apps/console`（管理面，可选内嵌 `nm-runtime`）与 `apps/gateway`（超轻量数据面壳，仅装配 `nm-runtime`）；`nm-runtime` 包含全部运行时逻辑，可挂在两个应用中；不部署 gateway 时 console 单应用对外提供 `/api/d/**` 与 `/v1/**`；不设 shell 壳 |
| 扩展（Extension） | Comlino 不可变制品（tgz + lock），包含后端 Cordis Component、前端 Pactor Module、资源与配置声明 |
| 插件（Plugin） | 函数式插件包（`manifest.yaml` + 可选标准函数 + 标准 Schema）；由宿主 PluginManager 安装校验，`FunctionPluginAdapter` 包装为内部 Cordis Component 后注册到内部 registry；不是 Comlino Extension |
| Observer | 请求完成后接收用量/成本/耗时事件的插件扩展点（异步、不可修改响应） |
| Live Monitor | 路由监控实时看板的数据通道：`MEMORY_FIRST` 优先 Runtime 内存实时快照，不可用/无数据回退查询 `nm_request_log` 最近窗口聚合；`DATABASE_ONLY`（分布式多实例）直接查库；不使用 Redis；Console 进程内短 TTL 缓存可选 + SSE/轮询查询 |
| 管理面页面契约 | Pactor 页面 YAML 中 `dataSources` 与 `/api/d/**` 端点的映射约束，由 `contract.test.ts` 校验 |

## 7. 文档维护约定

- 每份文档均标注状态、日期、关联文档与阶段落地说明；设计变更时同步更新对应文档与本索引。
- 文档只定义**目标架构与演进路径**；当前已落地的 Mock 阶段代码与 `docs/refactor-design.md` 冲突时，以当前源码与 `AGENTS.md` 为准，并在对应文档记录差异。
- 涉及数据库、接口、权限、资源码、插件契约的变更必须同步：
  - 数据库： `02-data-model-and-entity-design.md` + 迁移脚本变更说明；
  - 接口/资源码： `04-api-and-interface-design.md` + `10-security-and-permissions.md`；
  - 监控/日志： `06-monitoring-design.md` / `07-logging-and-audit.md` / `08-data-collection-and-aggregation.md`；
  - 规范： `12-development-standards.md`。
