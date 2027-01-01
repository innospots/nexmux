# 03 模块划分与包结构

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（目标生产架构：应用仅 `apps/console` + `apps/gateway`，不设 shell 壳；`nm-runtime` 可同时装配进 gateway 与 console，`apps/gateway` 仅为超轻量壳；当前第一阶段由过渡壳 `apps/shell` + `nm-console` 实现） |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [数据模型](./02-data-model-and-entity-design.md) · [接口设计](./04-api-and-interface-design.md) · [开发规范](./12-development-standards.md) |


> **实现状态（2027-01-01）**：`packages/nm-console/src/server/mock/**` 已整体删除（无 MockStore/fixtures）；`nm-console` 的兼容适配层位于各 feature `service/`（不建 entity/repository/migrations）；新增 `apps/console`（管理面，Admin preset + `nm-console` 扩展 + `nm-runtime` 辅助挂载，不暴露 `/v1`）与 `apps/gateway`（纯数据面，仅 `nm-runtime` + HTTP 快照拉取）；`apps/shell` 过渡壳已删除；`apps/console` 默认内嵌 `nm-runtime` 提供 `/v1/**`，`apps/gateway` 作为独立数据面壳存在。依赖方向由 `eslint.config.mjs` 的文件级 `no-restricted-imports` 门禁强制校验。


## 1. 目标与原则

1. **feature-first**：按业务域（provider、model、route、access、ops、stats、settings、monitor、plugin 等；用户/角色/登录日志/审计不建业务域，复用 Comlino 框架）组织目录，禁止全局 `components/`、`endpoints/`、`pages/`、`services/` 大桶。
2. **依赖单向**：`apps/* → nm-console / nm-runtime → nm-core → @comlino/*`；`nm-console` 与 `nm-runtime` 互不依赖、互相禁止 import。
3. **领域与传输分离**：`nm-core` 不依赖 Fastify/Pactor/React/HTTP；实体只做持久化；Model 不可变、realm/transport-neutral；Service 拥规则/事务/编排；VO/Mapper 只在端点边界。
4. **内部 Cordis + 对外函数式插件**：平台扩展（`nm-console`/`nm-runtime`）以 Cordis Component / Comlino Extension 交付；可选能力插件放 `plugins/`，对外是标准函数 + `manifest.yaml` 描述文件（不依赖 Cordis/Comlino/Nexmux），由宿主 `FunctionPluginAdapter` 包装为内部 Cordis Component；插件实现不进入核心包。目标阶段只保留 `apps/console` 与 `apps/gateway` 两个应用做组合根/启动壳，不设 `apps/shell` 壳。**所有运行时逻辑与功能都落在 `packages/nm-runtime`；`nm-runtime` 可同时装配进 `apps/gateway` 与 `apps/console`**——`apps/gateway` 只是超轻量启动/配置/监听壳；不部署 gateway 时 `apps/console` 挂载 runtime 后即可对外提供完整 `/v1/**` 能力。
5. **前后端边界清晰**：页面 DSL 与实际模块分离；前端只通过 `/api/d/**`（管理）与 `/v1/**`（运行时）交互；客户端不 import 服务端/Node/`@comlino/*` 内部。
6. **最小模块粒度**：一个文件一个清晰职责（一文件一 Service/Repository/端点路由），禁止大文件堆多个实现类/定义类；单文件 ≤ 300 行、单方法 ≤ 50 行、单类 ≤ 15 个方法，超限按能力拆分（详见 [12 文档 3.1](./12-development-standards.md#31-文件与模块粒度最小模块原则)）。

## 2. 目标 workspace 结构

```text
nexmux/
├── apps/
│   ├── console/                   # 管理面应用（Admin realm：登录/布局/菜单/Pactor Host + nm-console；可选内嵌 nm-runtime，单应用部署时同时提供 /v1/**）
│   └── gateway/                   # 超轻量数据面壳（仅组合根/配置/扩展装配/监听；全部运行时逻辑在 packages/nm-runtime）
├── packages/
│   ├── nm-core/                   # 领域核心（实体/仓储/服务/契约/快照/计费/迁移，无 HTTP/UI）
│   ├── nm-console/                # 管理面扩展：/api/d/** + Pactor 页面/组件 + 资源目录
│   ├── nm-runtime/                # 数据面扩展：/v1/** 网关管线 + 协议适配 + 策略 + 遥测
│   ├── plugin-sdk/                # @nexmux/plugin-sdk（可选开发辅助）：类型定义/本地校验/测试/CLI；插件运行时零依赖
│   └── nm-plugin-*/               # 可选：第三方/官方函数式插件包（manifest.yaml + 函数入口 + schemas）
├── plugins/                        # 官方插件目录（独立函数式插件包；manifest.yaml + JS 函数入口；不编入核心包）
│   ├── README.md                  # 插件目录规范/类型说明/打包与启用方式
│   ├── providers/                 # 供应商类插件（协议适配 + 供应商库模板；含订阅/OAuth 授权型供应商）
│   │   └── default-providers/     # 官方默认供应商插件：一个插件内含多个常用供应商模板/适配器（不按供应商拆插件）
│   ├── tools/                     # 工具/技能类插件（tool-skill 类型；以下为示例，实际清单按价值确定）
│   │   ├── web-search/            # 示例：Web 搜索工具插件
│   │   ├── privacy-search/        # 示例：隐私搜索工具（v1 无页面；v2 才规划可选页面）
│   │   ├── mcp-connector/         # 通用 MCP 接入插件（连接多个 MCP Server，映射 tools/prompts 到注册表；不是独立插件类型）
│   │   ├── mcp-github/ ...        # 可选示例：仅特殊鉴权/精选工具/领域提示词的 MCP Server 才独立成包
│   │   └── prompt-skills/         # 示例：提示词技能主题包（PromptSkill 属于工具/技能类；每 skill 一文件；不按单条提示词建包）
│   ├── monitors/                  # 监控类插件（指标/Observer/看板面板）
│   └── middleware/                # 中间件类插件（加解密/脱敏/提示词/封装/结构调整）
├── config/
│   ├── extensions.admin.yaml       # 管理面（admin realm）扩展期望状态
│   ├── extensions.admin.lock.yaml  # 管理面锁定制品摘要（apply 写入）
│   ├── extensions.standalone.yaml  # 目标数据面（standalone realm）扩展期望状态
│   ├── extensions.standalone.lock.yaml # 数据面锁定制品摘要（apply 写入）
│   └── plugins.lock.yaml           # 函数式插件期望状态（id/version/digest/targets；多节点一致性校验）
├── docs/                          # 产品功能、重构方案、技术设计文档
├── scripts/                       # 构建/打包/安装/apply/验收脚本
├── archive/legacy/                # 归档（只读）
└── pnpm-workspace.yaml
```

> **目标阶段应用只保留 `apps/console` 与 `apps/gateway`（不保留 `apps/shell` 壳）**：`apps/console` 装配 `nm-console`（Admin realm、Pactor host），并可按部署配置同时装配 `nm-runtime`；`apps/gateway` 是超轻量壳，仅加载配置、扩展期望状态并装配 `nm-runtime`、管理监听/进程生命周期，**不得包含任何业务逻辑/实体/仓储/服务/管线/协议适配**。分离式部署时 `apps/console` 只装 `nm-console`、`apps/gateway` 装 `nm-runtime`；单应用部署时仅部署 `apps/console` 并同时装配 `nm-runtime`，由 Console 对外提供 `/api/d/**` 与 `/v1/**`（不需要 gateway）。过渡壳 `apps/shell` 已删除；当前由 `apps/console`（默认内嵌 runtime）与 `apps/gateway` 两个应用承载。

### 2.1 官方插件目录 `plugins/` 规范

- **定位**：`plugins/` 存放官方/第三方可选**函数式插件包**（不编入 `nm-core`/`nm-console`/`nm-runtime` 核心包；不要求 Comlino Extension 四文件）；每个插件目录以一个 `manifest.yaml`（YAML，不使用 JSON；含必填 `targets`，由 `nm-core` 内置的版本化 meta-schema 校验）描述 + 可选 ESM 函数入口 + YAML 标准 Schema 文件交付，由宿主 PluginManager/FunctionPluginAdapter 封装为内部 Cordis Component 后加载。插件作者不依赖 Cordis/Comlino/Nexmux 包；`@nexmux/plugin-sdk` 仅作可选开发辅助。
- **核心包零内置可选能力**：`nm-core` 只提供 `Tool`/`PromptSkill`/`ProviderTemplate` 等插件契约与 registry；`nm-console`/`nm-runtime` 只提供调用入口、插件中心/页面宿主与执行管线；**不在任何 package 中定义具体工具、技能、提示词、搜索、MCP、默认供应商模板、监控或可选中间件实现**。停用/删除 `plugins/` 下全部插件后，核心仍可启动、管理配置、路由与基础模型调用，仅对应插件能力目录为空/不可用（验收需覆盖）。
- **工具/技能/提示词/MCP 插件拆分（按实际边界，不机械套示例）**：插件类型仍是四类，MCP/搜索/PromptSkill 不是独立插件类型，均归入 tool-skill 类型插件；搜索、MCP 接入、Prompt 技能主题包按能力域与维护边界拆包放 `plugins/tools/<name>/`；一个插件可包含相关多个工具/技能/提示词，但每个定义独立函数/文件（如 `tools/search.js`、`prompts/code-review.md`、`mcp/client.js`），配置/标准 Schema（YAML）按能力域拆文件，`manifest.yaml` 只做声明聚合（`index.js` 仅导出/转导出）；禁止单文件堆叠大量定义与配置（遵循 [12 开发规范 3.1](./12-development-standards.md#31-文件与模块粒度最小模块原则)）。不要“一服务一插件”或“一条提示词一插件”。
- **MCP 功能插件**：核心不内置 MCP 宿主；默认用通用 `plugins/tools/mcp-connector/`（一个插件可配置多个 MCP Server，stdio/HTTP+SSE/Streamable HTTP）把 MCP tools/prompts 动态映射注册为平台 `Tool`/`PromptSkill`；只有需要特殊鉴权、精选工具集或领域提示词时才另拆 `plugins/tools/mcp-<name>/`。连接配置/认证走插件 `setup`/`auth`，不新增核心表。
- **按类型分目录**：`providers/`（供应商，含订阅/OAuth 授权）、`tools/`（工具/技能）、`monitors/`（监控）、`middleware/`（中间件）；页面不是独立类型；**v1 不包含插件 UI/页面/插槽贡献**（v2 规划），一个插件同时具备多类后端能力时以主要类型归档。
- **供应商插件可含多个供应商**：一个供应商插件在 `manifest.yaml` 中声明多个 `providers.templates` 数据和可选 `providers.adapters` 函数；官方默认供应商库放 `plugins/providers/default-providers/`，内含市面常用模型供应商模板（OpenAI、Anthropic、Gemini、DeepSeek、通义千问、Kimi、智谱、豆包/火山方舟、OpenRouter、Azure OpenAI、Ollama、OpenAI-Compatible 等）与所需适配器函数，**不按供应商逐个拆插件**；模板按供应商拆数据文件（如 `providers/openai.yaml`），`index.js`/`manifest.yaml` 只聚合声明。
- **工程结构**（每个插件一致，最小）：`manifest.yaml`（唯一必需 manifest，YAML；含 `targets`）、`index.js`/`.mjs`（有函数能力时的 ESM 入口）、`schemas/*.yaml`（标准 Schema，YAML）、`prompts/`/`providers/`（数据/模板可选）、`test/`；`package.json` 仅 npm 分发/自身依赖需要时添加；**不需要** `extension.yaml`/`pactor.module.json`/`resource-catalog.yaml`，也不需要 Cordis/Comlino/Nexmux 构建器；**v1 不接受 `ui` 字段**（v2 规划，v1 未知字段默认校验失败）。
- **workspace/安装与分发**：根 `pnpm-workspace.yaml` 可纳入 `plugins/*/*` 便于统一测试（非必须）；插件安装由宿主 PluginManager 支持本地目录/NPM/Git tag/tgz → 复制到宿主插件目录（内容摘要寻址、不可变）并校验 `manifest.yaml`（meta-schema + `targets`）/入口导出/标准 Schema/摘要/可选签名；`config/plugins.lock.yaml` 记录 `id/version/digest/targets/source`，Console 与 Gateway 各节点启动/加载时校验本地插件与 lock 一致，版本/摘要漂移在诊断中报告（Runtime 缺失 gateway 目标插件导致依赖它的供应商/能力不可用并明确诊断，不静默降级）；配置与授权存 `nm_plugin_instance`/SecretStore（含 `plugin_version`/`artifact_digest`），初始未配置状态 `NEEDS_CONFIG`/`NEEDS_AUTH`；`config/extensions.*.yaml` 仍用于平台扩展（nm-console/nm-runtime）期望状态，不再要求插件使用 Comlino Extension 制品；插件代码不热替换。
- **与第三方插件一致**：官方插件不得绕过鉴权/审计/计费/指标规范；可被用户停用/卸载（按扩展生命周期）。

### 2.2 `nm-runtime` 双挂载与部署形态

- **Runtime 包完整性**：`packages/nm-runtime` 拥有全部运行时能力：`/v1/**` 外部接口、协议适配、路由/策略执行、鉴权/限流/熔断、计费、遥测、配置快照、清理/聚合任务、插件 registry 等；不依赖 `nm-console`、`apps/*` 或页面框架。
- **`apps/gateway` 超轻量壳**：只包含进程入口、配置加载、扩展期望状态/装配 `nm-runtime`、HTTP 监听端口与启动/退出编排；不写业务逻辑、不定义端点实现/协议/管线/实体/仓储/服务/任务，所有功能调用/装配 `nm-runtime` 公开入口。
- **双挂载**：`nm-runtime` 作为可组合的 Cordis Component/Preset 同时支持被 `apps/gateway` 与 `apps/console` 装配。Console 单应用模式下，`apps/console` 同时装配 `nm-console` 与 `nm-runtime`，同一个应用/进程对外提供 `/api/d/**` 与 `/v1/**`（及 `/metrics`、`/healthz`、`/readyz`）；不部署 `apps/gateway` 时运行时能力完全一致，使用同一实现、契约与测试。
- **依赖与通信**：`nm-runtime` 不 import `nm-console`；内嵌时通过 `nm-core` 契约/快照源抽象交互（进程内快照源或 Console 内部快照接口），配置快照仍以 `snapshotHash` 为一致性依据；`nm-console` 也不 import `nm-runtime`，应用组合根可同时依赖两者完成装配。
- **扩展/插件 targets**：Comlino `extension.yaml` 合法 targets 为 `admin`/`portal`/`standalone`：`nm-console` 声明 `targets: [admin]`；`nm-runtime` 声明 `targets: [admin, standalone]`（`admin` 供 `apps/console`（admin realm）内嵌、`standalone` 供 `apps/gateway`（standalone realm）使用；`backend.components` 分别提供 `admin`/`standalone` 两个 realm 入口，共享同一实现但不得把一个 realm 指向另一个 realm 的组件入口）。函数式插件 manifest 的 `targets` 为 `console`/`gateway`（可同时声明；宿主按自身宿主类型过滤加载，Runtime 拒绝使用缺失 `gateway` target 的适配器/中间件/监控能力）。
- **启动/端口/配置**：两种形态使用相同的 runtime 配置（监听端口、`/v1/**` 路径、快照源、`liveMonitorMode` 等可由应用配置注入）；Console 内嵌时同一应用需区分管理端口/路由与外部 runtime 访问策略（管理 `/api/d/**` 不对公网暴露，`/v1/**` 按部署对外或经网关暴露），通过路由前缀与外层网络/Ingress 策略隔离。

## 3. `nm-core` 包结构

```text
packages/nm-core/
├── package.json
├── tsconfig.json
├── extension.yaml                        # id=nexmux.core、targets=[admin, standalone]；backend contributions + admin/standalone components（发布核心服务）；persistence.namespace=nexmux_core、migrations=./migrations；无 HTTP/UI
├── src/
│   ├── index.ts                          # 公开导出（仅契约/服务接口/模型，保持最小）
│   ├── shared/
│   │   ├── domain/                       # 基础值对象：Money、Tokens、Latency、PageResult、AuditMeta
│   │   ├── errors/                       # Comlino/Codes 映射辅助、Nexmux 公共错误语义
│   │   ├── contracts/                    # 服务接口、插件契约（导出给 nm-console/nm-runtime/插件）
│   │   ├── util/                         # id 生成、时间、hash/加密辅助抽象（不依赖 Node 的放接口）
│   │   └── constants/
│   ├── provider/
│   │   ├── domain/
│   │   │   ├── entity/                   # ProviderEntity、ProviderCredentialEntity、ProviderModelEntity（供应商模型目录条目/模型实例）
│   │   │   ├── model/                    # ProviderModel（modelFamily/目录元数据/成本价格方案引用）、CredentialRef、ProviderCapability
│   │   │   ├── status/                   # ProviderCodes（defineCodes('NEXMUX_PROVIDER', ...) 业务状态码）
│   │   │   ├── constant/                 # 共享资源码常量/领域常量（realm 包声明暴露）
│   │   │   ├── types/                    # 领域类型/枚举
│   │   │   └── mapper/                   # Entity ↔ Model 转换（纯函数）
│   │   ├── repository/                   # 按聚合拆文件：ProviderRepository、ProviderCredentialRepository、ProviderModelRepository（接口/实现/查询辅助分文件；不在 domain/ 下）
│   │   ├── service/                      # 按能力拆文件，一文件一 Service：ProviderQueryService、ProviderLifecycleService、ProviderCredentialService、ProviderModelSyncService（同步即刷新供应商模型目录）
│   │   └── index.ts
│   ├── model/                            # 只读 ModelCatalog 聚合（无实体/表/仓储）：按 model_family 汇总 nm_provider_model
│   │   └── ...                           # ModelCatalogService、ModelFamilyModel、跨供应商实例/路由引用查询、默认参数模板查询（realm VO 在 nm-console）
│   ├── pricing/                          # PriceBookEntity（唯一实体）、版本/激活服务、PricingResolver（COST/SELL 解析）
│   ├── route/                            # Route（成员/规则等值对象内聚 config_json，成员直接引用 providerModelId）、RouteVersion
│   ├── access/                           # Client（config_json 含 routeGrants/quotaRules/rateLimitRules）、ClientAppKey、ClientTemplate
│   ├── ops/                              # RequestLog（含 usage/cost/trace/meta JSON + detailRef）、MetricAggregate；明细正文不落库（Runtime 本地明细日志）
│   ├── monitor/                          # LiveSnapshot 类型、MetricAggregate、AlertRule/Event 契约
│   ├── settings/                         # SnapshotBuilder 契约/确定性快照构建（含 providerModels/routes/priceBooks，snapshotHash 标识；无 config_revision）；服务/外观设置复用框架 Settings 适配
│   ├── plugin/                            # 函数式插件描述/契约/校验/加载契约，以及 ProviderAdapter/ProviderTemplate/Tool/PromptSkill/Monitor/Middleware 等内部注册表接口
│   └── migrations/                       # 扩展迁移：三方言齐全、统一 logical id、校验和不可变
│       ├── sqlite/                       # 本地 dev/单机 SQLite
│       ├── mysql/                        # 测试/生产 MySQL
│       └── postgresql/                   # 测试/生产 PostgreSQL（与 Comlino 三方言规范一致）
├── test/                                 # 领域/服务/契约/迁移测试
└── README.md
```

职责边界：
- `nm-core` **不依赖** `nm-console` / `nm-runtime` / Fastify / Pactor / React / REST DTO 框架；只依赖 `@comlino/base` 等公共库和 MikroORM（实体/迁移）。
- **不包含**用户/角色/登录日志/操作审计实体与服务：复用 Comlino Admin IAM/Identity/Audit/LoginAudit；`nm-core` 只定义 Nexmux 业务领域（Provider/Model/Route/Access/Ops/Monitor/Settings/Plugin 契约）。
- 只导出真实需要的服务接口、模型与契约（保持 API 最小）；内部 repository 实现不导出给消费者，由 Service 封装。
- **模型目录与定价边界**：`nm_provider_model` 即供应商模型目录条目（模型实例），`nm_provider`/`nm_provider_model` 归属 Provider feature；`model` feature 只做按 `model_family` 的只读目录聚合，无实体、无表、无仓储；`pricing` feature 拥有 `PriceBook` 与 `PricingResolver`。路由成员直接引用 `providerModelId`，不经过逻辑模型。
- `nm-core` 拥有实体与三方言迁移，并通过 Comlino 扩展贡献注册（`cm_extension_migration` 记录执行；具体由 `comlino db migrate` 独立执行）；`nm-console`/`nm-runtime` 启动不建表、不自动迁移；请求 DTO/VO/Mapper 属于 realm 包（`nm-console`），不在 `nm-core` 中定义 HTTP request/vo。

## 4. `nm-console` 包结构

```text
packages/nm-console/
├── package.json
├── extension.yaml                        # id=nexmux.console、targets=[admin]、backend/frontend 入口
├── pactor.module.json                    # basePath=/console、yamlRoot=src/pages、clientEntry=src/client/index.tsx
├── resource-catalog.yaml                 # 资源码目录（view/operation 分组、本地化）
├── resources/i18n/{zh-CN,en-US}.json     # 服务端文案（扩展贡献注册）
├── src/
│   ├── server/
│   │   ├── contributions.ts              # 启动前纯声明：资源、消息/i18n（迁移由 nm-core 拥有并贡献）
│   │   ├── component.ts                  # 扩展入口：组合各 feature component（只组合，不写业务）
│   │   ├── （app 宿主入口属于 apps/console / 当前过渡壳 apps/shell；不得新增在 nm-console 包内）
│   │   ├── provider/
│   │   │   ├── component.ts              # 创建 Provider 各拆分 Service（Query/Lifecycle/Credential/ModelSync），注册端点
│   │   │   ├── domain/request/           # 请求 DTO + Zod/JSON Schema（一文件一请求）
│   │   │   ├── domain/vo/                # 传输 VO（一文件一 VO）
│   │   │   ├── mapper/                   # Model → VO（按能力拆分）
│   │   │   ├── endpoint/                 # 一文件一路由：list/create/update/enable/disable/delete/pull-models…（handler 只做边界）
│   │   │   ├── register-provider-endpoints.ts        # 仅注册清单聚合（按子资源可拆多个 register-*.ts）
│   │   │   └── register-provider-model-endpoints.ts # 子资源端点注册聚合（模型目录/同步）
│   │   ├── model/（只读模型目录聚合） pricing/ route/ access/ ops/ stats/ settings/ monitor/ plugins/ (插件中心/配置/授权/诊断/工具目录只读聚合自插件注册表；MCP/搜索/PromptSkill 均以 Tool/PromptSkill 能力进入；核心不内置具体实现；插件 UI/页面宿主为 v2)
│   │   └── mock/                         # 仅第一阶段：MockStore、fixtures、mock/service/mapper（目标态移除；含 iam/audit/login 模拟数据）
│   ├── client/
│   │   ├── index.tsx                     # 只聚合 extensions = { components, actions, messages }
│   │   └── shared/
│   │       ├── components/               # 当前第一阶段跨 feature 的共享 UI（目标逐步按 feature 分目录）
│   │       ├── actions.ts / shared.messages.ts
│   │       └── styles.css
│   └── pages/
│       ├── sitemap.yaml                  # 仅声明页面路由（菜单由 apps/console 应用级 sitemap 定义；当前过渡期暂在 apps/shell）
│       ├── provider/*.yaml
│       ├── model/*.yaml                  # 模型目录（只读聚合视图，无新增/编辑/删除模型资产）
│       ├── pricing/*.yaml                # 价格方案（COST/SELL 版本与激活）
│       ├── route/*.yaml
│       ├── access/*.yaml
│       ├── ops/*.yaml
│       ├── stats/*.yaml
│       ├── settings/*.yaml
│       └── shared/login.yaml
├── test/
│   ├── contract.test.ts                  # 页面/接口/资源码/打包契约
│   └── mock-endpoints.test.ts / 领域测试
└── dist/ dist-module/                    # 构建产物（不手工修改）
```

规范要点：
- **每个 feature 一个 `component.ts`**：声明 Cordis `inject` / `provides`，注册端点/服务，返回清理函数；`src/server/component.ts` 只做组合。
- **一个端点文件一个路由**：`src/server/<feature>/endpoint/<verb>-<name>.endpoint.ts`，统一走 `createApi`/`ApiRegistry`，声明 `id/method/path/access/schema/successStatus/dataScope`。
- **最小模块粒度**：Service、Repository、Mapper、端点注册聚合均按能力拆文件，一文件一实现类；禁止一个 feature 只放一个超大 `service.ts` / `repository.ts` / `endpoints.ts`；具体阈值与拆分要求见 [12 文档 3.1](./12-development-standards.md#31-文件与模块粒度最小模块原则)。
- **两个入口**：`contributions.ts` 只做启动前纯声明（无 DB/定时器/HTTP 副作用）；component 才执行装配。
- **页面与客户端组件分离**：页面 YAML 由 Pactor 运行时直接读取，只存在服务端 `src/pages/`；客户端组件位于 `src/client/shared/components`（目标按 `src/client/<feature>` 拆分），不 import 服务端/Node/@comlino 内部。
- **mock 位置**：当前第一阶段 `src/server/mock/`（`store.ts`、`fixtures/`、各 feature `*.mock.ts`）；真实后端接入后按 feature 迁出，不保留在运行时包。
- **宿主固定资源码**（来自 `resource-catalog.yaml`/contributions，静态声明，不按插件动态生成）：`nexmux.console.plugin:view`、`nexmux.console.plugin:manage`、`nexmux.console.tool:view`、`nexmux.console.tool:invoke`、`nexmux.console.internal:read`（仅 service/internal）；Comlino 资源目录在启动收集期冻结，不能运行时追加资源码。

## 5. `nm-runtime` 包结构

```text
packages/nm-runtime/
├── package.json
├── extension.yaml                        # id=nexmux.runtime、targets=[admin, standalone]；backend.components 分别声明 admin（console 内嵌）与 standalone（gateway）入口，共享同一实现
├── src/
│   ├── contributions.ts                  # 纯声明：内部资源码（nexmux.runtime.internal:read 等）、迁移/消息（如适用）
│   ├── component.ts                      # Runtime 组件工厂：装配 GatewayServer、SnapshotRuntime、PolicyEngine、Telemetry；由 admin/standalone 两个 realm 入口复用
│   ├── snapshot/
│   │   ├── snapshot-runtime.ts           # 内存只读 ConfigSnapshot + snapshotHash 条件拉取/原子切换
│   │   ├── snapshot-source.ts            # 快照源抽象：分离部署经 Console 内部快照接口（ETag=snapshotHash）条件拉取；console 同进程内嵌时用进程内快照源适配器；不直连配置表
│   │   └── snapshot-types.ts
│   ├── gateway/
│   │   ├── http/                         # GatewayRouteRegistry 声明式协议路由（/v1/chat/completions、/v1/responses、/v1/models 等；非 /api 外部协议面受控例外，禁止散落裸 Fastify 路由）；/api/internal/** 等内部接口走 ApiRegistry
│   │   ├── pipeline.ts                   # 请求管线编排（鉴权→限流→路由→策略→上游→转换→计费→观测）
│   │   ├── context.ts                    # RequestContext（requestId/traceId/client/route/attempts/usage...）
│   │   └── errors.ts                     # 网关错误映射（OpenAI-compatible error）
│   ├── protocol/
│   │   ├── ir.ts                         # 内部中间表示（请求/响应/流事件/工具调用/推理内容）
│   │   ├── adapters/                     # openai-chat、openai-responses、anthropic-messages、embeddings…
│   │   ├── sse.ts                        # SSE 编解码，eventsource-parser 封装
│   │   └── registry.ts
│   ├── routing/
│   │   ├── model-resolver.ts             # 对外模型 ID/alias → route
│   │   ├── rule-matcher.ts               # 分发规则条件匹配
│   │   ├── strategy/                     # 内置策略实现 + 注册表
│   │   └── decision-trace.ts             # 规则/候选/切换决策轨迹
│   ├── provider/
│   │   ├── upstream-client.ts            # Undici Agent/连接池/流式请求
│   │   ├── credential-resolver.ts        # CredentialRef → 解密材料（不落日志）
│   │   ├── provider-adapter.registry.ts  # 内置协议适配器 + 插件 ProviderAdapter（含 default-providers 插件）
│   │   └── model-catalog.ts
│   ├── policy/
│   │   ├── circuit-breaker.ts            # Cockatiel policy 工厂/缓存
│   │   ├── retry.ts / timeout.ts / bulkhead.ts
│   │   ├── rate-limit.ts / quota.ts      # 单实例 rate-limiter-flexible RateLimiterMemory；多实例数据库 nm_limit_counter 原子计数
│   │   └── concurrency-queue.ts          # P-Queue（按 provider/model/credential/global 分组）
│   ├── usage/
│   │   ├── usage-extractor.ts            # 上游 usage / 估算器
│   │   ├── cost-calculator.ts            # Decimal.js 计费
│   │   └── usage-events.ts               # UsageRow/Attempt/Decision/Billing 事件
│   ├── telemetry/
│   │   ├── logger.ts                     # Pino 实例/redact/serializers
│   │   ├── metrics.ts                    # prom-client 注册/指标定义
│   │   ├── histogram.ts                  # HdrHistogramJS 滚动窗口（Runtime 内存实时统计）
│   │   ├── live-buffer.ts                # LiveTelemetry 内存实时环/5s 桶/事件环（MEMORY_FIRST）
│   │   ├── tracing.ts                    # OTel API 桥接/span 工具
│   │   └── observer.ts                   # 有界队列 + ObserverRegistry 派发
│   ├── jobs/                             # Croner：健康探测、指标聚合、清理、告警评估
│   ├── plugins/
│   │   └── registry.ts                   # 实现 nm-core 插件契约的 registry（网关侧）
│   └── ...
└── test/
```

规范要点：
- **不设 `src/server/` 分层**：`nm-runtime` 仅服务端运行时代码（无前端页面/客户端入口），目录直接为 `src/<feature>/`（`contributions.ts`、`component.ts` 在 `src/` 根），避免多余的 `src/server/` 包裹；`nm-console` 因同时包含 `src/client` 与 `src/pages` 才保留 `src/server`。
- `nm-runtime` 不 import `nm-console`；只依赖 `nm-core` 契约/领域模型（以及 Comlino 服务/HTTP 基础能力）。
- 协议适配器与插件契约分离：通用协议适配器实现在 `protocol/adapters` 内置；默认供应商插件 `default-providers` 通过 `ProviderTemplate` 定义常用供应商并引用经 `ProviderAdapter` 注册的适配器（特殊厂商可自带 adapter），第三方同样通过 `ProviderAdapter`/`ProviderTemplate` 插件注册到 `provider-adapter.registry` / `provider-templates` 注册表。
- 热路径内禁止读取 `nm-console`/DB 配置：唯一读取配置入口是 `SnapshotRuntime`；定时器/后台任务统一挂到 `component` 生命周期并在 disposer 清理。
- 观测实现与业务分离：`telemetry/*` 只接收事件/指标，不反向依赖 pipeline；Observer 插件通过 `telemetry/observer.ts` 的有界队列派发。

## 5.1 插件宿主适配与可选开发工具

```text
packages/plugin-sdk/                  # 可选开发辅助（dev only，插件运行时不依赖）
├── package.json                      # @nexmux/plugin-sdk
├── src/
│   ├── types.ts                      # PluginFunction/PluginContext/Manifest/能力函数的 TS 类型（纯类型）
│   ├── validate.ts                   # 本地校验 manifest.yaml / 标准 Schema（YAML，可选）
│   ├── testing.ts                    # 本地 mock ctx + 函数单测辅助（可选）
│   └── cli/                          # 可选 nexmux-plugin init/validate/test（不生成 Comlino 四文件）
└── test/

packages/nm-core/src/plugin/          # 插件契约与宿主加载契约（运行时代码，宿主内部）
├── schema/plugin-manifest.v1.schema.yaml # 版本化 manifest meta-schema（YAML，标准 Schema 语义；严格校验未知字段/能力约束）
├── manifest.ts                       # manifest.yaml 解析/结构校验（YAML；apiVersion/id/版本/targets/entry/能力/Schema 引用）
├── contracts.ts                      # 四类能力标准函数签名与输入输出类型
├── loader.ts                         # PluginLoader（读取描述/入口/导出函数校验/Schema 编译）
└── adapter.ts                        # FunctionPluginAdapter 契约（Cordis Component 封装由 runtime/console 宿主实现）

packages/nm-runtime/src/plugins/      # 宿主内部 Cordis 适配与注册表服务（provider/tools/monitors/middleware）
packages/nm-console/src/server/plugin/# 插件中心/配置/授权/诊断端点与宿主页面（读取 manifest + adapter 诊断）
```

- `nm-core` 只定义函数插件描述/契约/校验与宿主加载契约，不把 Cordis 类型暴露到插件侧；Cordis Component 包装、配置/授权/清理、内部注册表都在宿主包内实现。
- `plugins/*` 插件运行时不需要 `@nexmux/plugin-sdk` 或任何宿主包；可不带 `package.json` 直接用 Node ESM 运行；SDK 仅用于可选类型提示/本地测试/CLI，不承载宿主运行时逻辑。
- 插件安装由宿主 PluginManager 完成（本地目录/NPM/Git tag/tgz → 校验 `manifest.yaml`（meta-schema + `targets`）、入口导出、标准 Schema、摘要/签名 → 内容摘要寻址的不可变本地插件目录 + `config/plugins.lock.yaml` 记录 + `nm_plugin_instance` 状态；不要求 Comlino Extension 生命周期，不生成/依赖 `extension.yaml` 等四文件；平台扩展（`nm-console`/`nm-runtime`）仍走 Comlino Extension。多实例/双应用部署时各节点必须按同一 `plugins.lock.yaml` 安装（Console 插件中心展示各节点漂移诊断）。

## 6. Pactor 前端模块与前端的目录归属

- 页面 YAML 只放 `packages/nm-console/src/pages/<feature>/*.yaml`（服务端保存；不拷贝到 `public/`/`dist/`）。
- 自定义 React 组件按 feature 放 `src/client/<feature>/components/`；当前第一阶段许多组件位于 `src/client/shared/components/`，后续新增应优先 feature 目录，既有共享组件可按需迁移。
- 客户端模型类型放 `src/client/<feature>/models/`，镜像端点 VO 但本地声明，不 import 服务端代码。
- 文案：客户端 `src/client/<feature>/<feature>.messages.ts`；服务端 `resources/i18n/<locale>.json`；页面 DSL 需要 i18n 时使用已登记键 `$i18n{}`。
- 客户端动作（actions）沿用现有模式：`src/client/shared/actions.ts`（或按 feature 拆分）注册到 Pactor `actions`，仅封装浏览器侧无法用表达式表达的逻辑（流式模拟/丰富交互）；无状态动作优先。

## 7. 包依赖与构建约束

### 7.1 依赖矩阵

| 包 | 可依赖 | 禁止依赖 |
| --- | --- | --- |
| `nm-core` | `@comlino/*`（base/service 类型）、MikroORM（sqlite/mysql/postgresql 驱动）、decimal.js、Zod、yaml（manifest 解析） | Fastify、React、Pactor、`nm-console`、`nm-runtime` |
| `nm-console` | `nm-core`、`@comlino/*`、Pactor 客户端、Zod、decimal.js（如需） | `nm-runtime`、Pactor 服务端内部实现、Node API 泄漏到 client |
| `nm-runtime` | `nm-core`、`@comlino/*`、Fastify、Undici、Cockatiel、rate-limiter-flexible（仅单实例内存限流）、P-Queue、eventsource-parser、prom-client、hdr-histogram-js、pino、decimal.js、systeminformation、Croner | `nm-console`、Pactor/React、页面 DSL |
| `apps/console`（管理面应用，可内嵌 runtime） | `nm-console`、`nm-core`、可按配置装配 `nm-runtime`、Comlino 运行时、Pactor Host（可选 `plugin-sdk` 仅开发期） | 业务领域逻辑、运行时管线/协议/任务实现、直接写业务 SQL |
| `apps/gateway`（超轻量数据面壳） | `nm-runtime`、`nm-core`、Comlino 运行时 | 业务逻辑、实体/仓储/服务/端点实现、网关管线/协议适配/计费/遥测/任务等任何 runtime 实现；不得直接写业务 SQL |
| `plugin-sdk`（可选开发辅助） | 无运行时必需依赖（仅类型/标准 Schema/测试辅具） | 任何宿主内部实现、业务表/仓储；不成为插件运行时依赖 |
| `plugins/*`（函数式插件包） | 仅标准 JS + `manifest.yaml`/YAML 标准 Schema 数据（Node 标准能力）；不依赖宿主/框架包（可选开发期用 `plugin-sdk`） | `nm-core`/`nm-console`/`nm-runtime` 内部实现、`@comlino/*`、Cordis、其他插件私有状态 |

### 7.2 模块边界执行手段

- pnpm workspace 的包依赖声明（禁止非法包依赖；client tsconfig 不包含 server 目录）。
- TypeScript path/包 exports 仅暴露公共入口（`nm-core` 的 `src/index.ts`、`nm-console` 的 `./manifest`/`./client`/`./styles.css`），禁止深层 import 其他包内部目录。
- 约定 + code review + 新增 lint 检查（禁止 `@comlino/*` 服务端内部 import 到 client、禁止 `nm-console` ↔ `nm-runtime` 互引）。
- 扩展能力必须经 `nm-core` 契约接口；宿主内部通过 Cordis 服务 `nexmux.plugins` 注册/提供插件能力，插件自身仅按 `manifest.yaml` + 标准函数交付，不直接访问实现类或 `ctx.get`。

### 7.3 构建产物

| 包/目标 | 产物 | 说明 |
| --- | --- | --- |
| `nm-core` | 编译 JS + `.d.ts`（或 workspace TS 源码引用）、扩展制品 | SQLite/MySQL/PostgreSQL 三方言迁移随包发布目录；不打包页面 |
| `nm-console` | `dist/server/*`、`dist-module/*`、`dist/nexmux.console-<ver>.tgz` | `pactor module build` 生成 dist-module 与 Manifest；Comlino pack 生成扩展 tgz |
| `nm-runtime` | `dist/*`（如 `dist/contributions.js`、`dist/component.js` 与 admin/standalone realm 入口）、扩展 tgz | 目标 `nexmux.runtime` 扩展（targets admin/standalone）；包含全部运行时实现；`/v1/**` 入口可由 `apps/gateway` 或 `apps/console`（内嵌 runtime）加载 |
| `apps/console` | `dist/web`、`dist/server` | 管理面应用（Admin realm + Pactor host）；单应用模式同时装配 `nm-runtime` 对外提供 `/v1/**`；`vite build` + `tsc`，生产资源由服务端托管 |
| `apps/gateway` | 极简服务端产物（启动/装配壳） | 超轻量数据面壳，仅装配 `nm-runtime`+监听/进程配置；不含业务逻辑；不暴露 Console 页面 |

## 8. 第一阶段到目标结构的迁移映射

| 当前目录/数据 | 目标去向 | 动作 |
| --- | --- | --- |
| `apps/shell/src/server/yaml/pages/*.page.yaml`（当前过渡壳系统页面） | `nm-console/src/pages/system/*.page.yaml` 或 `settings/*.page.yaml` | 保持同一 `pageId` 迁移至 `nm-console`，或由 `apps/console` 作为应用级页面；迁移后移除过渡页面 |
| `packages/nm-console/src/pages/*` | 保持 feature 子目录 | 仅补充新页面/字段；隐藏页（成本/模型/详情）保留 |
| `packages/nm-console/src/server/mock/**` | 移除或仅保留原型测试使用 | 真实实现后由 `nm-core` 实体/仓储/服务与真实 endpoint 替换；mock 契约测试保留或改造为端到端测试 |
| `packages/nm-console/src/server/<feature>/{domain,endpoint,mapper}` | 保留在 `nm-console`（端点/VO/Mapper）；领域逻辑下沉 `nm-core` | 端点→Service 调用，删除 mock mapper 逻辑 |
| `nm-core/README.md` 占位 | 完整领域核心包 | 按第 3 节结构建设，先实体/迁移/仓储/服务，再快照/插件契约 |
| `nm-runtime/README.md` 占位 | 完整数据面包 | 按第 5 节建设，先 `/v1/**` 管线与协议适配，再策略/遥测/插件 |
| `apps/shell` 过渡壳 | 不进入目标结构；拆为 `apps/console`（管理面+可选内嵌 runtime）与 `apps/gateway`（超轻量 runtime 壳）后移除 | 迁移装配根、页面、配置/扩展 desired state 与部署入口；所有运行逻辑归位 `nm-runtime`；目标不设 shell 壳 |

## 9. 关联文档

- [整体架构](./01-overall-architecture.md) · [数据模型](./02-data-model-and-entity-design.md) · [接口与契约](./04-api-and-interface-design.md) · [扩展与插件体系](./05-extension-and-plugin-system.md) · [开发规范](./12-development-standards.md)
