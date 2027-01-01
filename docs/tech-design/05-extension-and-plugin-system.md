# 05 扩展体系与网关插件能力体系设计

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（目标生产架构；当前第一阶段仅落 Comlino Extension / Cordis Component / Pactor Module，插件 SDK/registry/官方插件目录为后续阶段） |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [模块与包结构](./03-module-and-package-structure.md) · [接口设计](./04-api-and-interface-design.md) · [数据模型](./02-data-model-and-entity-design.md) · [模型调用](./09-model-invocation-design.md) · [监控体系](./06-monitoring-design.md) · [开发规范](./12-development-standards.md) |

## 1. 目标与统一机制

1. **一个插件可同时扩展后端能力与页面展示**，插件类型只按**扩展机制/执行语义**划分为四类：**供应商、工具/技能、监控、中间件**；**页面不是独立插件类型**——任何插件有需要都可以通过框架的插件体系声明页面/插槽（页面是插件的可选通用能力）。**MCP、搜索、提示词技能都不是独立插件类型**：它们分别作为工具/技能类插件下的接入协议、工具来源或能力形态存在（`Tool` / `PromptSkill` 契约），不得另建 MCP 类型/注册表或提示词类型/注册表。不同插件类型有各自的扩展实现机制（各自的接口、注册表、执行点），但底层**扩展与插件基础机制完全统一**（Comlino Extension 交付 + Cordis 组件装配 + `@nexmux/plugin-sdk` 定义 + 统一注册/配置/授权/诊断/清理）。
2. **官方插件目录 `plugins/`**：仓库根目录维护 `plugins/`，官方插件按类型放在该目录下（见第 2 节），每个插件是独立扩展包，可作为 Comlino 扩展安装/启用（部分需安装后在页面完成配置或授权后才可用）；**核心业务包（`nm-core`/`nm-console`/`nm-runtime`）只提供插件契约、注册表、调用入口与通用页面容器，不内置具体可选能力实现**。
3. **工具与技能全部以插件提供**：工具是"给模型调用的代码工具封装定义"（name/description/input schema/output schema/handler/UI）；技能（Prompt Skill）是可复用的提示词/能力模板，可绑定工具与适用模型。**分类按能力契约而非内容形态**：`Tool`（可执行能力）与 `PromptSkill`（提示词/技能模板）统一隶属于“工具/技能”插件类型，由同一个 `tool-skill` 插件类型注册；搜索是工具类插件的一种，MCP 是工具/技能的外部能力来源（由 connector 插件动态注册为 `Tool`/`PromptSkill`），提示词技能是插件可提供的另一种能力形态。插件内每个工具/技能定义按文件拆分；核心包不定义任何具体工具/技能/提示词/搜索/MCP 实现。
4. **中间件**：对请求上下文、输入/输出进行干预（加密/解密、脱敏/还原、增加提示词、封装/解包、结构调整等）。
5. **安装后配置与授权**：插件可声明初始化设置表单（配置项）与授权方式（API Key/校验、OAuth2 点击授权、设备码等）；控制台插件中心/详情页根据声明自动渲染设置与授权入口，授权状态持久化，未完成配置/授权的插件不进入运行时就绪态。
6. 安装来源支持 **NPM 包**、**Git 仓库**、本地 tgz/目录；沿用 Comlino 扩展 `validate → pack → install → plan → apply → [migrate] → restart` 不可变制品与 lock 机制，不绕过框架、不热装。
7. **默认供应商由插件提供，不在系统初始数据中预置**：全新安装不写入任何 `nm_provider`/`nm_provider_model`/`nm_provider_credential`，也不建供应商模板表；仓库 `plugins/providers/default-providers/` 作为官方默认供应商插件，内含市面常用模型供应商的模板定义（`ProviderTemplate`）与所需 `ProviderAdapter`。**一个插件可包含多个供应商**，不按供应商逐个拆插件；用户从模板创建后才产生 `nm_provider` 实例。第三方也可用供应商插件贡献模板/适配器；模板 code 全局唯一（标准厂商 code 由默认插件占用，第三方使用命名空间前缀），冲突时插件加载失败，不得覆盖。
8. **可选能力零内置、可整体移除**：工具、技能/提示词、搜索、MCP、监控扩展、可选中间件、默认供应商等全部位于 `plugins/` 独立插件包中，不写入 `packages/nm-core`、`packages/nm-console`、`packages/nm-runtime` 任何业务包源码/迁移/初始化数据；核心只保留契约、registry、执行/管理入口（如 `tools`/`promptSkills` 注册表、`/api/d/tools`、插件中心页面容器）。停用或彻底移除 `plugins/` 下所有插件后，系统仍可正常启动、管理配置、路由与基础模型调用，只是工具/技能/模板目录为空、相关增强能力不可用，不产生启动失败或核心故障。

## 2. 仓库 `plugins/` 目录与官方插件

```text
nexmux/
├── plugins/                                  # 默认集成的官方插件（可独立打包为 Comlino 扩展）
│   ├── README.md                            # 目录规范/类型说明/打包与启用方式
│   ├── providers/                           # 供应商类插件（协议适配 + 供应商模板；含订阅/OAuth 授权型供应商）
│   │   ├── default-providers/               # 官方默认供应商插件：一个插件内含多个常用供应商模板/适配器（OpenAI、Anthropic、Gemini、DeepSeek、通义千问、Kimi、智谱、豆包/火山方舟、OpenRouter、Azure OpenAI、Ollama、OpenAI-Compatible 等）
│   │   └── subscription-oauth/              # 特殊授权型供应商插件示例（订阅账号/OAuth；普通厂商不单独建插件）
│   ├── tools/                               # 工具/技能类插件（tool-skill 类型；含搜索、MCP connector、提示词技能等；示例清单，按实际价值增减）
│   │   ├── web-search/                      # 示例：Web 搜索工具插件（配置搜索服务/API Key/OAuth）
│   │   ├── privacy-search/                  # 示例：隐私搜索（tool + 可选页面/页签）
│   │   ├── mcp-connector/                   # 通用 MCP 接入插件（一个插件可配置多个 MCP Server；映射为 Tool/PromptSkill，不是独立插件类型）
│   │   ├── mcp-github/ ...                  # 可选示例：有特殊鉴权/精选工具/领域提示词的 MCP Server 才独立成插件，不逐个 MCP Server 建包
│   │   └── prompt-skills/                   # 示例：提示词技能包（按主题组织多个 PromptSkill，每个 skill 一文件；不按单条提示词建插件）
│   ├── monitors/                            # 监控类插件
│   │   └── prometheus-exporter/  latency-insights/ ...
│   └── middleware/                          # 中间件类插件
│       ├── pii-masking/  prompt-injection-guard/  request-transform/ ...
├── packages/
│   ├── nm-core/  nm-console/  nm-runtime/
│   └── plugin-sdk/                          # @nexmux/plugin-sdk 与 nexmux-plugin CLI
```

- **workspace 接入**：根 `pnpm-workspace.yaml` 增加 `plugins/*/*`（或按类型分组纳入），每个插件是独立 npm 包（`@nexmux/plugin-<name>` 或独立 scope），可独立构建、测试、pack 为扩展 tgz。
- **官方插件的默认集成**：应用部署时通过 `config/extensions.admin.yaml`（及目标 `extensions.runtime.yaml`）默认期望安装/启用所需官方插件；是否默认启用由扩展预设决定（需要外部凭据/授权的插件安装后状态为 `NEEDS_CONFIG`/`NEEDS_AUTH`，配置授权完成后 `READY`）。
- **双挂载部署与插件 targets**：`nm-runtime` 可同时装配在 `apps/gateway`（独立数据面超轻量壳）与 `apps/console`（单应用部署时内嵌 runtime 对外提供 `/v1/**`）；`nm-runtime` 扩展的 targets 需覆盖两种应用（如 `admin`、`gateway` 或 `shared`），供应商/工具/监控/中间件插件声明 targets 时也需覆盖其可运行形态（如 `admin` + `gateway`），同一插件制品在两种部署形态下复用同一实现与注册机制，不复制插件逻辑。
- **默认供应商插件（`default-providers`）**：包名建议 `@nexmux/plugin-default-providers`、插件 id `default-providers`、targets 同时覆盖 `admin`（向 Console 供应商库注册模板）与 `gateway`（向 Runtime 注册适配器）；在一个插件内聚合多个 `defineProviderTemplate`（每个供应商一个模板文件，如 `src/server/providers/openai.ts`、`anthropic.ts`、`deepseek.ts`、`qwen.ts`…）与所需 `defineProviderAdapter`；`nexmux.plugin.ts` 只做聚合声明。常见厂商复用内置协议适配器，仅在签名/鉴权/模型目录行为特殊时提供厂商级 adapter；新增常用供应商只需在插件内新增模板文件并聚合，不新建插件包、不改核心。
- **供应商模板不落库、初始表为空**：模板由已安装并启用的供应商插件在加载时注册到 `providerTemplates` 注册表，插件停用/卸载时自动注销；全新数据库的 `nm_provider`、`nm_provider_model`、`nm_provider_credential` 无任何种子数据，迁移与启动都不预置供应商。用户从模板创建供应商时，把模板默认值（Base URL/协议/图标/分类/高级配置/默认模型预设）复制到 `nm_provider`（记录 `source_template`）与可选的 `nm_provider_model`，凭证仍需用户单独配置/授权；模板后续升级只影响新建实例，不自动改写已有供应商。插件停用后模板从库中下架，已创建实例数据保留，依赖缺失 adapter 的调用不可用并在健康/诊断中报告（不静默降级）。
- **工具/技能/提示词/MCP/搜索插件均不进入核心包**：常用工具（如 web-search、privacy-search、HTTP/时间/JSON 等）、Prompt 技能（如代码审查、摘要、客服话术）、MCP 接入能力都以 **tool-skill 类型插件**放 `plugins/tools/<name>/`，每个插件独立包；核心 `nm-core` 只定义 `Tool`/`PromptSkill` 契约与 registry，`nm-console`/`nm-runtime` 只提供通用调用入口与页面宿主，不在源码中定义具体工具、技能、提示词、搜索或 MCP 实现。插件被停用/卸载后相应目录项/工具/技能自动消失，核心继续运行（验收时须覆盖“清空 `plugins/` 仍可启动与基础调用”）。
- **一个工具插件可包含多个相关定义但必须拆文件**：每个工具/技能/提示词定义独立文件（如 `src/server/tools/web-search.tool.ts`、`src/server/skills/code-review.skill.ts`），配置/Zod schema 按能力域拆分（`src/server/config/*.ts`），`nexmux.plugin.ts` 只做聚合声明；禁止单文件塞入大量工具定义与配置（遵循 [12 开发规范 3.1 最小模块原则](./12-development-standards.md)）。不相关的能力集合拆成独立插件（搜索、MCP 接入、提示词主题包、监控各自成包）；但不要机械地“一个外部服务一个插件包”或“一条提示词一个插件包”，按实际复用/权限/维护边界分组。
- **MCP 不是独立插件类型，而是工具/技能类插件的接入协议**：`plugins/tools/mcp-connector/`（通用连接器，配置多个 MCP Server）负责连接 MCP Server（stdio / HTTP+SSE / Streamable HTTP、鉴权、超时/取消/重连/清理），把 MCP 暴露的 tools/prompts 动态映射注册到 `tools`/`promptSkills` 注册表（命名空间 `<pluginId>.<server>.<tool>`），沿用统一权限/配额/日志/脱敏；MCP Server 配置与密钥走插件 `setup`/`auth` + `nm_plugin_instance`/SecretStore，不新增核心表。具体 `mcp-<name>` 插件只在需要特殊鉴权、精选工具集合或领域提示词时拆包，不为每个 MCP Server 单独建包。
- 官方插件与第三方插件使用完全相同的 SDK/注册/安装机制，不享受绕过权限/审计/计费的特权；两者区别仅是来源标识，均不在核心包中硬编码。

## 3. 统一基础机制与四类插件的差异

### 3.1 统一基础层（所有类型共用）

| 机制 | 统一实现 |
| --- | --- |
| 交付/安装 | Comlino Extension（`extension.yaml` + `pactor.module.json`（可选）+ `resource-catalog.yaml` + 后端组件/前端模块）；`validate → pack → install → plan → apply → [migrate] → restart`；lock/签名；NPM/Git/tgz 安装（`nexmux-plugin add`） |
| 代码定义 | `defineNexmuxPlugin({ id, name, version, targets, compatibility, config, setup?, auth?, backend, pages })`；由 SDK 校验并生成四文件与构建入口 |
| 装配 | Cordis Component：`inject`（`nexmux.plugins`/`api` 等）→ `apply(ctx)` 注册到统一注册表并返回清理函数；`contributions.ts` 仅纯声明 |
| 配置与初始化 | `config`（运行配置，Zod schema）+ `setup`（安装后初始化表单定义，可为空）；Console 插件中心渲染表单/校验/保存，状态 `NEEDS_CONFIG` → `READY` |
| 授权 | `auth`（API Key/Secret + 校验、OAuth2 授权码/设备码、自定义组件）；OAuth 回调路由、Token 加密存储/刷新、状态 `NEEDS_AUTH` → `AUTHORIZING` → `READY/ERROR`；点击「授权」按钮触发 |
| 页面贡献 | `pages`（`definePage`/`defineToolPage`）、`slots`（`defineSlot`）；Pactor 页面 DSL 或 React 组件，由 Console `PageRegistry`/`SlotRegistry` 与前端模块装配 |
| 资源与权限 | SDK 自动生成资源码 `nexmux.plugin.<id>:view` / `:invoke` / `:manage`（写入 `resource-catalog.yaml` 并注册框架资源目录）；页面/端点/工具调用分别校验 |
| 运行时上下文 | 统一注入 `config`（已校验）、`setup` 配置、`secrets` 引用解析元数据、`logger`（Pino child，带 pluginId）、`metrics`（prom-client 注册，`nexmux_plugin_<id>_*` 前缀/受控标签）、`tracer`、`signal`；插件不得直接读宿主内部 |
| 生命周期与清理 | 随扩展加载/卸载/停用；组件 disposer 注销注册项/工具/页面/插槽/定时器/监听器；重启生效（不热装） |
| 诊断 | 注册摘要、调用统计（次数/成功/失败/超时/丢弃/熔断）、配置/授权状态、最近错误（脱敏）；`/api/d/plugins/:id/diagnostics` 与插件中心只读展示 |
| 安全边界 | 插件为受信进程内代码，但不得绕过核心鉴权/限流/计费/审计/日志脱敏；配置中的密钥只允许 secret 引用/加密存储；页面组件受错误边界/权限约束 |

### 3.2 四类插件的实现机制差异（页面为任意插件可选能力）

| 类型 | 扩展目的 | 运行时接口（机制） | 典型后端扩展点 | 页面/初始化扩展 |
| --- | --- | --- | --- | --- |
| **1. 供应商** | 接入模型/服务供应商协议与供应商库模板（含订阅账号/OAuth 授权型供应商，订阅授权即供应商能力）；**一个插件可包含多个供应商模板与适配器** | `ProviderAdapter`（协议/上游请求）+ `ProviderTemplate`（供应商预设：code/分类/图标/默认 Base URL/协议/adapterId/授权方式/默认模型/默认高级配置）：`listModels?`、`testConnection?`、`prepareRequest?`、`refreshCredential?`、可选用量/额度探测；与 `nm_provider`/`nm_provider_model`/`nm_provider_credential` 配合 | `providerAdapters`、`providerTemplates` 注册表；调用测试/模型目录同步/上游请求构造；供应商模板列表/从模板创建；订阅型供应商的 OAuth/设备码授权、Token 刷新/状态由 `auth` + adapter 方法处理 | 供应商库模板列表（来自已启用插件，全新系统无预置供应商）+ 从模板创建；供应商配置表单（Base URL/协议/模型/高级参数）+ API Key 设置（secret 字段，写后掩码/只读+更新）、`verify` 连接测试、OAuth/订阅授权（点击授权/设备码/断开）；可由插件提供供应商详情插槽（如「隐私搜索」页签） |
| **2. 工具 / 技能** | 给模型调用/控制台使用的工具与 Prompt 技能（**全部由插件提供，核心包零内置定义**）；`PromptSkill` 属于本类型的另一种能力形态，搜索/MCP 也归入本类型（不是独立类型） | `Tool`：`id/title/description/inputSchema/outputSchema/handler(ctx,input)`（代码工具封装，供模型/工作流/控制台调用）；`PromptSkill`：模板/变量/适用模型/可选绑定工具；MCP 接入插件在内部连接 MCP Server 并把其 tools/prompts 映射注册为 `Tool`/`PromptSkill` | `tools`、`promptSkills` 注册表与调用入口（`POST /api/d/tools/:id/invoke`、运行时工具调用通道）；核心不定义具体工具/技能/提示词/搜索/MCP 实现，只提供契约/registry/执行容器；移除全部工具类插件后注册表为空但核心不受影响 | 初始化设置表单 + 授权（API Key/OAuth，如搜索服务或 MCP Server 授权）；工具/搜索/MCP 配置持久化到 `nm_plugin_instance`；工具/技能插件可按需附带页面或页面插槽（见第 7 节通用页面能力） |
| **3. 监控** | 扩展指标采集、导出、告警与看板面板 | `Monitor`/`Observer`：`onUsage(row: UsageRow)`、可选 `collect()`/`metrics`/`alertEvaluators`/`healthCheck`；异步有界队列、丢弃计数、标签白名单/基数约束 | `monitors`/`observers` 注册表；Prometheus 自定义指标/Remote Write/OTLP 导出、告警规则评估、健康探测；消费统一 `UsageEvent`/日志事件 | 告警/导出配置设置表单；OAuth/Token 授权（外部监控平台）；可按需声明看板/监控页面插槽（`dashboard.widgets`/`monitor.route.widgets` 等） |
| **4. 中间件** | 对上下文、输入/输出进行干预 | `GatewayMiddleware`：按阶段 `onRequest`（请求上下文/输入改写/拒绝）→ `onUpstreamRequest`（上游请求封装/加密/加头/结构改写）→ `onStreamEvent`（流事件解包/解密/脱敏/结构调整）→ `onResponse`（响应解包/解密/脱敏/结构改写）→ `onUsage`（只读观测）；`priority` 排序、阶段超时、失败隔离 | `middleware` 注册表；网关管线固定阶段执行；核心管线阶段（鉴权/限流/路由/协议/计费）与插件中间件分开，插件中间件按 priority 排序执行；每请求上下文 `ctx.state` 在阶段间共享 | 中间件配置表单（规则/开关/密钥引用/提示词片段等）；如需外部服务密钥可声明授权；可按需声明配置说明/诊断页面插槽 |

> 类型之间可组合在一个插件扩展中（如"隐私搜索"同时声明 `tools` + `pages/slots` + 可选 `monitor`；"订阅型供应商"属于供应商类，通过 provider adapter + `auth` OAuth 能力实现）；页面不是类型，而是所有插件都可选的通用页面贡献（见第 7 节）；底层仍是同一个 `defineNexmuxPlugin` 与同一个扩展生命周期。

## 4. 各类型接口定义（契约，位于 `nm-core/src/plugin`）

### 4.1 供应商 `ProviderAdapter` / `ProviderTemplate`（含订阅授权）

供应商类插件由两块组成，可同时存在于同一个插件中（**一个插件可声明多个模板与适配器**）：

- **`ProviderTemplate`（供应商模板/定义）**：供应商库中的预设条目，描述某家常用供应商如何接入（协议、默认 Base URL、授权方式、默认模型与参数、成本方案引用等）。模板只存在于插件注册表（`providerTemplates`），不建表、不写库、不含凭证。
- **`ProviderAdapter`（适配器）**：协议/上游适配实现；模板通过 `adapterId` 引用。常见厂商优先复用内置协议适配器（`openai-chat`/`openai-responses`/`anthropic-messages`/`gemini`/`openai-compatible` 等），仅当签名、鉴权、模型目录或请求行为特殊时在插件内提供厂商级 adapter；第三方也可新增协议适配器。

```ts
interface ProviderTemplateDefinition {
  code: string                     // 全局唯一模板 code（如 openai、anthropic、deepseek、openai-compatible；第三方用前缀命名空间）
  name: string
  description?: string
  category?: 'vendor' | 'cloud' | 'relay' | 'local' | 'custom'
  icon?: string
  docsUrl?: string
  adapterId: string                // 引用已注册的 ProviderAdapter
  protocol: ProtocolId             // 默认协议
  baseUrl: string                  // 默认 Base URL，创建实例时可覆盖
  auth?: { type: 'api_key' | 'oauth2' | 'device_code' | 'custom'; /* 模板默认授权方式 */ }
  defaultModels?: Array<{
    upstreamModelId: string
    modelFamily: string            // 跨供应商聚合键，如 openai:gpt-4o / anthropic:claude-sonnet-4
    displayName?: string
    contextWindow?: number
    capabilities?: string[]
    defaultParams?: Record<string, unknown>
    costPriceBookCode?: string
    costRate?: string
  }>
  defaultAdvanced?: Record<string, unknown> // 模板默认高级配置（请求头/默认参数/容错等，不含密钥）
  order?: number
  tags?: string[]
}

interface ProviderAdapter {
  id: string
  displayName: string
  protocols: ProtocolId[]
  // 可选声明默认授权方式（仍可通过插件 auth 覆盖/组合）
  auth?: { type: 'api_key' | 'oauth2' | 'device_code' | 'custom'; /* oauth2 配置 */ }
  listModels?(input: { provider: ProviderRef; credential: CredentialRef; signal: AbortSignal }): Promise<UpstreamModel[]>
  testConnection?(input: { provider: ProviderRef; credential: CredentialRef; signal: AbortSignal }): Promise<ConnectionTestResult>
  prepareRequest?(input: UpstreamRequestInput): Promise<UpstreamRequestPatch | void>
  refreshCredential?(input: { provider: ProviderRef; credential: CredentialRef; signal: AbortSignal }): Promise<CredentialPatch | void>
  quotaProbe?(input: { provider: ProviderRef; credential: CredentialRef; signal: AbortSignal }): Promise<UpstreamQuotaSnapshot | void>
}
```

- **模板与适配器注册**：插件在 `backend.providerAdapters` / `backend.providerTemplates` 中声明（SDK 的 `defineProviderAdapter` / `defineProviderTemplate`），加载时注册到 `providerAdapters` / `providerTemplates`，卸载/停用时清理；重复的 adapter id 或 template code 直接失败（标准厂商 code 由默认供应商插件占用，第三方使用自有前缀如 `acme.openai-proxy`）。`default-providers` 的 targets 为 `admin`（模板给 Console 供应商库）与 `gateway`（adapter 给 Runtime），同一插件包按 target 注册对应贡献。
- **模板由插件提供，不预置系统数据**：默认供应商插件 `plugins/providers/default-providers/` 在一个插件内包含多个常用供应商模板（OpenAI、Anthropic、Google Gemini、DeepSeek、通义千问、Kimi/Moonshot、智谱 GLM、豆包/火山方舟、OpenRouter、Azure OpenAI、Ollama、OpenAI-Compatible 等，具体清单随插件版本维护）；模板按供应商拆文件，插件入口只聚合。全新安装的 `nm_provider*` 表为空；`/api/d/provider-templates` 只读展示已启用插件注册表中的模板；从模板创建供应商时复制默认值并写 `nm_provider.source_template`，模板后续变更不改写已有实例。
- **默认模型预设与目录同步**：模板的 `defaultModels` 只是创建时的预置候选，可在创建供应商时写入 `nm_provider_model`（也可只创建供应商后通过 `pull-models` 调用 `listModels` 拉取/刷新目录）；`modelFamily` 与成本价格方案 code 仍按 [02 数据模型](./02-data-model-and-entity-design.md) 约定，模板不替代 `nm_provider_model`/`nm_price_book`。
- 订阅型供应商（如 OAuth 订阅账号）与 API Key 供应商同属 **供应商类插件**：授权 Token 只保存密文/secret 引用；`refreshCredential` 负责刷新订阅/访问令牌，`quotaProbe` 可选返回账号/订阅额度状态供展示；授权界面/回调/刷新由统一 `auth` 机制（见第 5 节）实现，不另建订阅插件类型/注册表。订阅型/特殊授权型供应商可以单独成一个插件，也可作为默认插件中的一个模板。
- 供应商 Adapter 可通过受控凭证句柄在 `prepareRequest` 中获取访问令牌，不能读取/记录刷新令牌明文。
- 模板/插件停用：模板不再可被新实例选择；已有 `nm_provider` 记录保留，`source_template` 仅逻辑引用；若其 `adapterId` 缺失（插件未启用/已卸载），该供应商不可用并进入健康/诊断告警，不静默回退到其他适配器。

### 4.2 工具 / 技能 `Tool`、`PromptSkill`

```ts
interface ToolDefinition<I = unknown, O = unknown> {
  id: string                       // 建议 <namespace>.<name>，如 privacy.search；对外唯一
  title: string
  description: string              // 给模型/用户看的描述（决定模型何时调用）
  inputSchema: ZodType<I>          // JSON Schema 自动导出给模型/前端表单
  outputSchema: ZodType<O>
  category?: string                // search / code / prompt / http / custom ...
  timeoutMs?: number               // 默认 30s，上限受平台配置
  permissions?: { invoke?: ResourceCode } // 默认 nexmux.plugin.<id>:invoke
  setup?: SetupField[]             // 工具配置表单（endpoint/参数等）
  auth?: AuthDefinition            // API Key/OAuth 授权
  execute(input: ToolExecuteInput<I>): Promise<O> // 参数：input/config/secrets/metrics/logger/signal/ctx
}

interface PromptSkillDefinition {
  id: string
  title: string
  description?: string
  template: string                 // 提示词模板（变量占位符 {{var}} 或声明式变量）
  variables?: ZodType<Record<string, unknown>>
  models?: string[]                // 适用模型（可选）
  tools?: string[]                 // 可在技能中调用的工具 id
  setup?: SetupField[]
}
```

- **工具是给模型调用的代码工具封装**：平台提供统一工具描述（name/description/input schema/output schema）供模型/调用方发现；执行时 SDK 校验入参/出参、注入配置/密钥引用/日志/指标、超时/取消与错误映射；工具可有独立的页面（`defineToolPage`）展示/配置/运行。
- **工具/技能/提示词全部插件化**：常用工具（web-search、privacy-search、时间/HTTP/JSON 转换等）、提示词技能（代码审查、摘要、客服话术等）、MCP 接入插件统一放 `plugins/tools/` 下独立插件包，由插件通过 `defineTool`/`definePromptSkill` 声明或按配置动态注册；核心 `nm-core` 只定义 `Tool`/`PromptSkill` 契约与注册表，`nm-console`/`nm-runtime` 只提供通用调用入口/页面容器，**不在任何 package 中定义具体工具、技能、提示词、搜索或 MCP 实现**。官方插件与第三方插件使用同一接口、权限、审计、诊断和页面机制；停用/移除插件只移除对应能力，不影响系统基础运行。
- **分类澄清（避免类型膨胀）**：插件类型仍是四类（供应商/工具技能/监控/中间件）。MCP 不是插件类型，只是外部工具/提示词的接入协议与来源；搜索不是插件类型，只是工具的具体实现；PromptSkill 不是独立插件类型，而是工具/技能类型下的提示词能力形态，可与 `Tool` 同插件交付或作为独立提示词主题包交付，但不要按单条提示词机械拆插件。
- **插件内定义拆分**：一个工具插件可包含多个相关工具/技能/提示词，但每个定义独立文件（如 `tools/web-search.tool.ts`、`skills/code-review.skill.ts`），每个能力域的 config/Zod schema 单独文件，插件入口 `nexmux.plugin.ts` 只做聚合；不相关的能力集合按插件拆分（搜索、MCP 接入、提示词主题包各自独立成包），避免单文件堆叠大量定义与配置。
- **MCP 功能插件**：核心不内置 MCP 宿主；通过通用 `plugins/tools/mcp-connector/`（一个插件可配置多个 MCP Server：stdio / HTTP+SSE / Streamable HTTP）把 MCP tools/prompts 映射注册为平台 `Tool`/`PromptSkill`（ID 命名空间 `<pluginId>.<server>.<tool>`）；仅在需要特殊鉴权、精选工具集合或领域提示词时才另拆 `mcp-<name>` 插件。连接配置/认证走插件 `setup`/`auth`，执行受统一超时、取消、并发、权限、配额、审计、脱敏约束，连接/进程/监听器在插件卸载时清理。
- **PromptSkill 定位**：作为插件交付的提示词/技能模板（模板、变量 schema、适用模型、可绑定工具），适合固定版本化、可授权/可审计的常用提示词包；若后续需要用户在控制台自助编辑/发布提示词，应作为独立的产品配置/数据能力设计，不要与“插件交付的 PromptSkill”混为一谈，也不把每条提示词做成一个插件包。

### 4.3 监控 `Monitor`

```ts
interface MonitorDefinition {
  id: string
  metrics?: MetricDefinition[]      // prom-client 指标定义（name 自动加 nexmux_plugin_<id>_ 前缀，标签受白名单/基数校验）
  observers?: Observer[]            // onUsage(row: UsageRow) 异步有界队列，不可阻塞请求
  exporter?: { start(ctx): void; stop(): void } // 可选：主动推送/拉取导出（OTLP/Webhook/Remote Write）
  evaluateAlerts?(ctx: MonitorContext): Promise<AlertCandidate[]> // 可选：告警扩展评估
  healthCheck?(ctx: MonitorContext): Promise<HealthResult>         // 可选
}
```

- 数据统一经 `UsageEvent`/`nm_request_log`/`nm_metric_aggregate` 口径，不另建插件私有监控表；导出器/外部监控平台地址/Token 由 `setup`/`auth` 配置（TLS、超时、重试、有界队列）。
- 页面可提供 `dashboard.widgets` / `monitor.route.widgets` 等看板插槽组件。

### 4.4 中间件 `GatewayMiddleware`

```ts
interface GatewayMiddleware {
  name: string                     // 第三方命名 <plugin>/<name>，不可覆盖核心阶段或其他插件中间件名
  priority?: number                // 升序执行（内置阶段处理与插件链分开；弱顺序约束）
  hooks: {
    onRequest?(ctx: GatewayRequestContext, req: GatewayRequest)       // 干预请求上下文/输入：增删参数、注入/追加系统提示词、封装请求结构、拒绝
    onUpstreamRequest?(ctx: GatewayAttemptContext, req: UpstreamRequest) // 上游请求：加密、签名/头封装、协议字段调整、结构转换
    onStreamEvent?(ctx: GatewayRequestContext, ev: ProtocolEvent)     // 流事件：解密、解包、脱敏、事件结构调整（逐事件，严格超时）
    onResponse?(ctx: GatewayRequestContext, res: GatewayResponse)     // 响应：解密、解包、脱敏、结构/内容改写
    onUsage?(ctx: GatewayRequestContext, row: UsageRow)               // 只读观测（不可修改响应/计费）
  }
}
```

- **典型中间件**：
  - 安全/隐私：敏感信息脱敏（`onUpstreamRequest` 遮罩，`onStreamEvent`/`onResponse` 还原或持续脱敏）、字段加密/解密；
  - 提示词：按路由/模型/Agent 追加系统提示词或前置指令（`onRequest`）；
  - 封装/解包：对请求/响应做协议适配补丁、扩展字段包装/拆包、结构转换（`onUpstreamRequest`/`onResponse`/`onStreamEvent`）；
  - 内容治理：关键词过滤、注入检测、输出审查（返回 reject 或改写事件）。
- 执行约束：各阶段预算（`onRequest` 默认 1s、单次流事件 20~50ms、`onResponse` 可配置）；异常/超时默认 **fail-open**（保留原请求/原事件透传），显式 reject 生效并记录审计/日志；连续失败/超时可暂时禁用该中间件并计数告警；`ctx.state` 仅请求内共享；中间件不能读取/修改底层密钥（凭据解析在核心受控层；加密/脱敏类中间件只操作业务字段/文本）。
- 执行顺序：核心内置阶段（鉴权/限流/路由/协议适配/计费）→ 插件中间件按 priority 排序；`onRequest` 可在路由前改写模型/提示，但鉴权/资源校验与审计在核心完成（不可绕过）。

## 5. 插件安装后配置与授权机制（Setup / Auth）

### 5.1 配置/初始化表单（`setup`）

- 插件通过 SDK 声明 `setup` 字段（与 `config` 运行配置可分离：`setup` 是安装后首次初始化所需的面向用户配置；也可用同一 `config` schema 渲染）：
  ```ts
  setup: [
    { key: 'endpoint', label: '服务地址', type: 'url', required: true, placeholder: 'https://...' },
    { key: 'defaultLang', label: '默认语言', type: 'select', options: [...], default: 'zh-CN' },
    { key: 'timeoutMs', label: '超时（毫秒）', type: 'number', min: 1000, max: 60000, default: 15000 },
    { key: 'enableCache', label: '启用缓存', type: 'switch', default: true },
    { key: 'apiKey', label: 'API Key', type: 'secret', secretRefKey: 'apiKey' } // 仅存密文/secret 引用
  ]
  ```
- Console 插件中心根据 `setup` 自动生成表单（Pactor Form/Field 或 SDK 组件），支持校验（Zod/字段规则）、保存、连接测试（`test` handler）；需要自定义 UI 时可声明 `setupComponent` 组件（更灵活页面）。
- 配置持久化：非敏感配置写 `nm_plugin_instance.config_json`；密钥/Token 写入 secret store（或加密后 `secret_cipher_json`）+ `secret_refs`；不存明文、不在日志/响应回显（`secret` 字段显示掩码/留空不修改语义）。
- 状态机：`INSTALLED → NEEDS_CONFIG`（存在必填 setup）→ `NEEDS_AUTH`（auth 未授权）→ `READY`；校验/授权失败 `ERROR`（保留上次可用凭据或降级，可重试）。未 `READY` 的插件不会注册运行时就绪能力（或按插件配置允许降级运行，明确标注）。

### 5.2 授权机制（`auth`）

| 授权类型 | 交互 | 后端/SDK 处理 | 存储 |
| --- | --- | --- | --- |
| `api_key` / `secret` | 表单填写密钥 → 点击「校验/保存」 | SDK `verify(input, ctx)` 可选校验（如调用外部服务验证）；保存密文 | 加密存储；页面只显示掩码/已配置标记 |
| `oauth2`（授权码 + PKCE 推荐） | 页面展示「授权」按钮 → 跳转外部授权页 → 回调 → 返回插件页显示已授权账号/状态 | SDK 包装 `authorizeUrl` 生成/state/PKCE；回调端点校验 state、`exchange` 换取 Token、刷新 Token 调度、`revoke`/断开 | refresh/access token 加密存储；`auth_json` 仅存状态/账号/过期时间/scope |
| `device_code` / 设备授权 | 页面点击「授权」→ 显示设备码/验证链接/二维码 → 轮询结果 | `authorize` 返回设备码，SDK/插件轮询 token 端点，成功后保存；超时/取消处理 | 同上 |
| `custom` | 插件提供自定义授权组件（如 CLI token、浏览器扩展回调等） | `authorizeStart`/`authorizeComplete`/状态查询由插件实现；SDK 提供回调路由与存储封装 | 同上（secret store） |

- 授权入口：插件中心/插件详情页显示授权状态（未授权/授权中/已授权/已过期/错误）、账号信息、「授权」「重新授权」「断开授权」「刷新/校验」按钮；OAuth 回调路由由宿主/SDK 注册（如 `/api/d/plugins/:id/auth/callback`），校验 `state`、一次性 code、防 CSRF/开放重定向；授权结果写框架审计（不建审计表）。
- 授权信息可被插件后端通过 SDK 受控读取（refresh token 仅在 SDK/SecretStore 内使用，业务代码只拿受控 access token 句柄/注入上游请求）；刷新失败标记过期/ERROR 并触发诊断/告警，必要时重新授权。
- 多实例/多配置：插件可按 `nm_plugin_instance` 支持多实例（如多个订阅账号/多个搜索服务连接），页面可选实例并展示各自状态；默认单实例简化。

## 6. SDK 封装设计（`@nexmux/plugin-sdk` + CLI）

### 6.1 代码定义

```ts
import { defineNexmuxPlugin, defineTool, defineSlot, defineProviderAdapter, defineProviderTemplate, defineMonitor, defineMiddleware, z } from '@nexmux/plugin-sdk'

export default defineNexmuxPlugin({
  id: 'privacy-search', name: { 'zh-CN': '供应商隐私搜索', 'en-US': 'Provider Privacy Search' }, version: '1.0.0',
  targets: ['admin', 'gateway'],
  compatibility: { nexmux: '>=1.0.0 <2.0.0', comlino: '^0.5.0', pactor: '^1.80.0' },
  config: z.object({ endpoint: z.string().url(), defaultLang: z.string().default('zh-CN'), timeoutMs: z.number().default(15000) }),
  setup: [
    { key: 'endpoint', label: '服务地址', type: 'url', required: true },
    { key: 'apiKey', label: 'API Key', type: 'secret', required: true }
  ],
  auth: { type: 'api_key', verify: async ({ secret, config, signal }) => { /* 校验连通性 */ return { ok: true } } },
  backend: {
    tools: [defineTool({
      id: 'privacy.search', title: '隐私搜索',
      description: '对隐私/敏感查询做脱敏后检索并返回结果',
      input: z.object({ query: z.string().min(1), providerCode: z.string().optional() }),
      output: z.object({ results: z.array(z.object({ title: z.string(), url: z.string(), snippet: z.string() })) }),
      async execute({ input, config, secrets, metrics, logger, signal }) { /* 调用搜索服务 */ return { results: [] } }
    })],
    monitors: [defineMonitor({ id: 'privacy-search.metrics', observers: [/* ... */] })],
    middleware: [defineMiddleware({ name: 'privacy/search-context', hooks: { onRequest(ctx, req) { /* 注入上下文 */ } } })]
  },
  pages: [
    defineSlot({ id: 'privacy-panel', slot: 'provider.detail.tabs', title: '隐私搜索', component: './client/PrivacySearchPanel', order: 90, access: { resource: 'nexmux.plugin.privacy-search:view' } }),
    defineToolPage({ id: 'privacy-page', toolId: 'privacy.search', route: '/tools/privacy-search', title: '隐私搜索', component: './client/PrivacySearchPage' })
  ]
})
```

- 类型定义函数：`defineProviderAdapter`、`defineProviderTemplate`、`defineTool`、`definePromptSkill`、`defineMonitor`、`defineMiddleware`（以及高级 `defineRoutingStrategy`/`definePricingRule`/`defineNotifier`）；页面/插槽是所有插件可选使用的通用贡献定义：`definePage`、`defineToolPage`、`defineSlot`（不构成独立插件类型）。均返回声明对象，由 SDK 校验、注册/清理。
- SDK 自动：从 `id` 规范化生成扩展 ID/包名建议（`nexmux.plugin.<id>` / `@nexmux/plugin-<id>` 可指定）、资源码（`view/invoke/manage`）、`resource-catalog.yaml`；从 Zod 生成 `extension.yaml.configuration` JSON Schema 与设置表单元数据；生成 `pactor.module.json`（有页面/组件时）与四个入口文件；注入 `inject`/`provides`/清理；生成注册代码（`ctx.get('nexmux.plugins')` 上注册各类能力）。
- CLI：`nexmux-plugin init/build/validate/pack/add/remove/config`；`nexmux-plugin test` 或 `@nexmux/plugin-sdk/testing` 提供内存 registry、配置校验、授权流程模拟与测试断言。
- 高级/手写：允许不使用 SDK 直接按 Comlino 四文件与 Cordis 契约开发，但仍需遵守统一 registry、资源码、配置/授权状态与诊断规范。

### 6.2 构建、打包与安装（NPM / Git）

```bash
# 开发/构建
nexmux-plugin init privacy-search --type tool,page   # 生成 plugins/tools/privacy-search 工程骨架
nexmux-plugin build                                   # 生成 extension.yaml/pactor.module.json/resource-catalog.yaml + dist/dist-module
nexmux-plugin validate
nexmux-plugin pack                                    # 生成扩展 tgz（可签名/摘要）

# 安装（三选一；都走 Comlino 扩展安装生命周期）
nexmux-plugin add @scope/nexmux-plugin-privacy-search@1.2.0       # NPM
nexmux-plugin add github:org/nexmux-plugin-privacy-search#v1.2.0  # Git（固定 tag/commit）
nexmux-plugin add ./dist/nexmux.plugin-privacy-search-1.2.0.tgz    # 本地 tgz / 开发 link
```

- 内部流程：解析来源（npm registry / git clone+build / tgz）→ 校验 `extension.yaml` 兼容性/签名/摘要 → `validate → pack(源码时) → install → plan → apply`（写 desired state + lock）→ 如声明迁移则提示/执行 `migrate` → 重启生效。安装不是热加载。
- 安装后首次使用：Console 插件中心列出插件状态；`NEEDS_CONFIG`/`NEEDS_AUTH` 时引导进入插件详情设置表单与授权按钮；完成后状态 `READY`，后端能力生效（扩展已加载，注册时读取配置；授权/配置变更后由宿主通知注册表刷新或重启/重载插件实例状态）。
- 配置/授权变更：写 `nm_plugin_instance` + secret store，更新运行配置需重启插件或通过宿主提供的受控 reload（默认不重启进程时可刷新 plugin registry 配置；若扩展配置变更需重启，按 Comlino 规则执行）；审计走框架 Audit。
- 生产安全：扩展签名/lock 校验（`allowUnsigned=false`）；私有 npm registry/git 凭据；离线环境安装 tgz；插件代码受信（非沙箱），安装需管理员权限。

## 7. 插件页面展示扩展（Pactor，任意插件可选能力，不是插件类型）

- 页面遵循 Pactor/Comlino 框架的插件/模块体系，任何插件（供应商、工具技能、监控、中间件）均可在需要时声明页面贡献/插槽；不存在独立的“页面类插件”。
- **页面贡献**：`definePage`（`id/route/title/icon/menu/hidden/activeMenu/access/schema(kind: yaml|component)/order`）；Console 的 sitemap/page 服务动态合并内置页面与已启用插件页面（按访问权限裁剪菜单）；`defineToolPage` 为工具提供独立运行/配置页（自动与 tool 关联、权限使用工具权限）。
- **插槽**：宿主提供稳定插槽（`provider.list.actions`、`provider.detail.tabs`、`provider.detail.sections`、`route.detail.sections`、`gateway.detail.tabs`、`gateway.list.actions`、`monitor.route.widgets`、`dashboard.widgets`、`settings.sections`、`plugins.detail.settings` 等）；插件 `defineSlot` 声明组件/顺序/访问资源；宿主 `SlotOutlet` 渲染并注入上下文 props；组件错误边界隔离、未知组件降级、样式作用域化（主题变量）。
- **插件中心页面（平台内置）**：`/console/plugins`（可隐藏/菜单名「插件」）：已安装插件列表/状态/配置与授权入口、设置表单（`setup`）、授权按钮/状态、诊断（注册能力、调用统计、错误）、官方/第三方标识；支持按插件类型筛选（供应商/工具技能/监控/中间件；页面能力作为标签展示）。该页面属于平台内置页面，不是插件自身贡献。
- **前端模块装配**：插件前端 `extensions = { components, actions, messages }` 由 Pactor 模块构建产物提供；SDK 自动生成组件导出；客户端仅通过 `@nexmux/plugin-sdk/client` 或标准 API 取数，不访问宿主内部。

## 8. 示例：供应商隐私搜索插件（后端工具 + 页面 + 设置/授权）

```text
plugins/tools/privacy-search/
├── package.json                       # @nexmux/plugin-privacy-search（含 nexmux 元信息）
├── nexmux.plugin.ts                   # defineNexmuxPlugin：setup/auth/tool/monitor/page/slot
├── src/server/privacy-search.tool.ts  # 调用外部隐私搜索服务（配置 endpoint/apiKey 或 OAuth 授权）
├── src/client/PrivacySearchPanel.tsx  # 供应商详情「隐私搜索」页签（输入/结果/状态）
├── src/client/PrivacySearchPage.tsx   # 独立工具页 /console/tools/privacy-search、OAuth 授权按钮/设置
└── test/                              # 工具入出参校验/授权/超时/页面元数据测试
```

- 安装后：插件中心显示需要配置/授权（`endpoint`、API Key 或「授权」按钮）；完成后供应商详情出现「隐私搜索」页签，工具目录出现 `privacy.search`（模型/控制台可调用，权限 `nexmux.plugin.privacy-search:invoke`）。
- 监控扩展示例：`plugins/monitors/latency-insights` 注册自定义指标/看板 widget，无需修改核心页面；中间件示例：`plugins/middleware/pii-masking` 在 `onUpstreamRequest` 脱敏、`onStreamEvent`/`onResponse` 还原；订阅示例：`plugins/providers/subscription-oauth`（供应商类）通过 provider adapter + `auth` OAuth 授权流程实现订阅账号接入与额度探测。

### 8.1 示例：默认供应商插件（一个插件多供应商）

```text
plugins/providers/default-providers/
├── package.json                        # @nexmux/plugin-default-providers（含 nexmux 元信息）
├── nexmux.plugin.ts                    # 聚合声明 providerAdapters/providerTemplates（只声明，不写实现）
├── src/server/
│   ├── adapters/                       # 特殊厂商 adapter（常见协议复用 runtime 内置适配器，可省略）
│   └── providers/                      # 每个供应商一个模板文件（最小模块原则）
│       ├── openai.ts                   # defineProviderTemplate({ code:'openai', adapterId:'openai-chat', baseUrl:'https://api.openai.com/v1', defaultModels:[...] })
│       ├── anthropic.ts                # adapterId:'anthropic-messages'
│       ├── google-gemini.ts            # adapterId:'gemini'
│       ├── deepseek.ts                 # adapterId:'openai-chat'（OpenAI 兼容）
│       ├── qwen.ts  moonshot.ts  zhipu.ts  volcengine-ark.ts  ...
│       ├── openrouter.ts  azure-openai.ts  ollama.ts  openai-compatible.ts
│       └── index.ts                    # 仅聚合导出模板列表
└── test/                               # 模板字段校验/唯一 code/适配器引用/创建供应商默认值复制测试
```

```ts
export default defineNexmuxPlugin({
  id: 'default-providers', name: { 'zh-CN': '默认供应商库', 'en-US': 'Default Providers' }, version: '1.0.0',
  targets: ['admin', 'gateway'],
  backend: {
    providerAdapters: [/* 仅特殊厂商需要；常见厂商复用内置协议适配器 */],
    providerTemplates: [openaiTemplate, anthropicTemplate, geminiTemplate, deepseekTemplate, /* ... */]
  }
})
```

- 初始状态：系统安装后没有任何供应商记录，供应商库模板由该插件（或其它已启用供应商插件）提供；用户选择模板 → 填写/授权凭证 → 创建供应商实例，才写入 `nm_provider` 等业务表。默认部署通过扩展期望状态安装启用该插件，但它与普通插件一样可停用/卸载/升级。

### 8.2 示例：常用工具/提示词/MCP 插件拆分（均在 `plugins/tools/`）

```text
plugins/tools/                           # 以下为示例，实际官方插件清单按产品价值与复用边界决定（均 tool-skill 类型）
├── web-search/                          # 示例独立插件包：Web 搜索工具
│   ├── package.json
│   ├── nexmux.plugin.ts                 # 聚合 tools/setup/auth（只声明）
│   ├── src/server/
│   │   ├── config/search.config.ts      # 插件/能力配置 Zod schema
│   │   └── tools/web-search.tool.ts     # 一个工具定义文件
│   └── test/
├── privacy-search/                      # 示例独立插件包：隐私搜索（tool + 可选页面页签）
├── mcp-connector/                       # 示例独立插件包：通用 MCP 接入（不是独立插件类型；一个插件可配置多个 MCP Server）
│   ├── nexmux.plugin.ts                 # setup(mcpServers 列表/传输方式/认证)/auth
│   └── src/server/mcp/
│       ├── client.ts                    # stdio / HTTP+SSE / Streamable HTTP 连接与清理
│       ├── register-tools.ts            # 把 MCP tools 映射注册到 tools 注册表
│       └── register-prompts.ts          # 把 MCP prompts 映射注册到 promptSkills 注册表
└── prompt-skills/                       # 示例独立插件包：按主题组织的提示词技能（PromptSkill 能力，不是独立插件类型）
    ├── nexmux.plugin.ts                 # 只聚合
    └── src/server/skills/
        ├── code-review.skill.ts         # 一技能/一提示词一文件
        ├── summarize.skill.ts
        └── support-reply.skill.ts
```

- 删除/停用 `plugins/tools/` 下全部插件后：`/api/d/tools` 目录为空，但核心管理面、配置、路由与基础 `/v1/**` 模型调用仍正常；插件可按需增删、替换供应商/搜索/MCP 实现，而不改核心包。

## 9. 阶段落地与验收

| 阶段 | 内容 | 验收 |
| --- | --- | --- |
| 第一阶段（当前） | 现有 `nexmux.console` 扩展 + Pactor 页面；`plugins/` 目录与 SDK 后续建设 | 现有扩展 validate/pack/install/plan/apply 与页面/契约测试通过 |
| 第二阶段 | `nm-core` 插件契约（四类：ProviderAdapter/ProviderTemplate/Tool/PromptSkill/Monitor/Middleware）与 registry 骨架；通用页面贡献 `PageRegistry`/`SlotRegistry`；`nm_plugin_instance` 表/secret 存储；默认供应商插件 `default-providers` 骨架（一个插件内多供应商模板/适配器，走统一 registry） | 初始无供应商；默认插件启用后模板列表/从模板创建供应商可用；内置能力经 registry 工作；生命周期清理/权限测试；配置/授权状态持久化 |
| 第三阶段 | `@nexmux/plugin-sdk` 运行时 + CLI 初版；`plugins/` 首批官方插件按实际价值落地（含 default-providers；示例：web-search、mcp-connector、prompt-skills、privacy-search、pii-masking、latency-insights 等，非固定清单）；设置表单/授权（API Key/OAuth）+ 插件中心页；NPM/Git/tgz 安装流程 | 初始无供应商/无工具技能；default-providers 启用后模板列表出现、从模板创建供应商并可调用；工具/提示词/MCP 插件安装→配置/授权→READY 后目录出现并可调用；**清空 `plugins/` 后核心启动/配置/基础调用验收通过**；OAuth 回调/刷新/断开测试；中间件脱敏/加密流程测试 |
| 第四阶段 | 全类型插件（供应商含订阅授权、工具/技能/提示词、MCP、监控、中间件）完整生命周期、多实例、更多官方工具/技能/MCP 插件；任意插件的页面/插槽扩展完善；诊断/告警/指标；配置注入补齐 | 四类插件各通过示例与扩展生命周期安装验收；工具/技能/提示词/MCP 均来自插件且不写入核心包；页面贡献由不同插件声明并生效；hook 超时/熔断/错误边界；插件失败/全部移除不影响核心链路 |
| 第五阶段 | 签名/lock/私有 registry、多版本兼容、性能/安全审计、插件运营升级/回滚 | 生产签名与回滚演练通过；插件可观测/审计接入；安全评审通过 |

## 10. 关联文档

- [整体架构](./01-overall-architecture.md) · [模块与包结构](./03-module-and-package-structure.md) · [接口与契约](./04-api-and-interface-design.md) · [数据模型](./02-data-model-and-entity-design.md)
- [模型调用技术方案](./09-model-invocation-design.md) · [监控体系](./06-monitoring-design.md) · [日志与审计](./07-logging-and-audit.md) · [安全与权限](./10-security-and-permissions.md) · [开发规范](./12-development-standards.md)
