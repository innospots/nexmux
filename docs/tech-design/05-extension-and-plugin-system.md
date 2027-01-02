# 05 扩展体系与网关插件能力体系设计

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（目标生产架构；当前第一阶段未落插件宿主，插件功能体系按本文演进） |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [模块与包结构](./03-module-and-package-structure.md) · [接口设计](./04-api-and-interface-design.md) · [数据模型](./02-data-model-and-entity-design.md) · [模型调用](./09-model-invocation-design.md) · [监控体系](./06-monitoring-design.md) · [开发规范](./12-development-standards.md) |


> **实现状态（2027-01-01）**：函数式插件宿主 `PluginHost` 已落地于 `packages/nm-runtime/src/plugins/`：支持 `manifest.yaml`（id/name/version/kind/entry/capabilities/configSchema/setupSchema/auth）校验、标准 JSON Schema 子集校验与 secret 字段分离、`plugins/plugins.lock.yaml` 摘要校验、`setup` / `authorize`（API Key + OAuth2 token exchange）/ `diagnostics` 标准函数、工具注册/调用与供应商模板注册；官方插件 `plugins/default-providers`（8 个供应商模板）与 `plugins/tools`（`current_time` / `json_format` / `text_stats`）已通过 lock 校验加载；插件配置与密文持久化到 `nm_plugin_instance`。`plugins/default-providers` 的供应商模板改为独立外部 YAML 目录（`providers/*.yaml`，schemaVersion/providers 结构，51 文件 101 个供应商（含参考目录补充的 Baseten、Cloudflare AI Gateway、Cloudflare Workers AI、GitHub Copilot），含 endpoints/links/i18n/models 等字段），通过 manifest `data.providers` 由宿主 PluginHost 通用加载注入 `context.data`，插件代码仅做映射，新增/修改供应商无需改插件代码（更新 `pnpm plugins:lock` 即可）。管理端点见 [04](./04-api-and-interface-design.md)，工具目录无插件时为空。


## 1. 目标与分层原则

1. **插件是核心之外的可选能力**：供应商模板/适配、工具、Prompt 技能、MCP 接入、监控扩展、可选中间件等全部以插件形式放在 `plugins/` 下的独立插件包中；`packages/nm-core`/`nm-console`/`nm-runtime` 只保留契约、registry、调用入口与通用页面容器。停用/删除全部插件后核心仍可启动、配置、路由与基础模型调用。
2. **插件类型按扩展机制分四类**：**供应商、工具/技能、监控、中间件**；页面不是独立插件类型，**v1 不包含插件 UI/页面/插槽扩展（v2 规划）**。MCP、搜索、PromptSkill 都不是独立插件类型：MCP 是工具/技能外部接入协议、搜索是工具实现、PromptSkill 是工具/技能类型下的提示词能力形态。
3. **对外函数式插件契约，内部 Cordis 插件模式**：
   - **对外（插件作者）**：每个插件只写一个 `manifest.yaml` 描述文件（YAML 语法，不使用 JSON 文件；所有元数据、能力、配置/授权、Schema 结构都在其中或由其中引用）+ 可选的标准函数导出文件；固定函数签名 `(input, ctx) => output`；**不依赖 Cordis、Comlino、Nexmux 内部包或必装 SDK**，可只用 Node 标准能力独立开发与单测。
   - **对内（宿主）**：`nm-core`/`nm-runtime`/`nm-console` 内部仍采用 Cordis 插件/组件模式；宿主 `PluginLoader` + `FunctionPluginAdapter` 读取插件描述与函数，将其封装成内部 Cordis Component，注入生命周期、配置、密钥、日志、指标与清理，再注册到内部注册表。Cordis 只在宿主内部出现，插件作者无感知。
4. **默认供应商由插件提供**：全新库不写入任何 `nm_provider`/`nm_provider_model`/`nm_provider_credential`，也不建模板表；`plugins/providers/default-providers/` 以插件内多供应商模板/适配器提供常用供应商定义（一个插件可含多个供应商），用户从模板创建后才产生业务表记录。
5. **安装后配置与授权**：插件在 manifest 中声明配置 Schema（标准 Schema：JSON Schema 语义、YAML 表达）+ `setup` 表单元数据与授权方式（API Key、OAuth2 授权码/PKCE、设备码等）；宿主插件中心渲染表单/授权按钮，配置/密钥/状态持久化到 `nm_plugin_instance` 与框架 SecretStore，未就绪插件不注册运行时能力。OAuth state/PKCE verifier 等临时状态加密存 `nm_plugin_instance.auth_json.pendingAuth`（一次性、TTL 10 分钟、共享 DB，多实例安全），回调事务性消费后清除，过期由 `retention-cleanup` 清理。
6. **安装来源与多节点一致性**：本地目录 / NPM 包 / Git 固定 tag / tgz；由宿主 PluginManager 校验 `manifest.yaml`（meta-schema + `targets`）、入口导出、标准 Schema 与摘要/签名后，安装到内容摘要寻址的不可变插件目录；`config/plugins.lock.yaml` 记录 `id/version/digest/targets/source`。Console/Gateway 各节点启动与加载时校验本地插件与 lock 一致，漂移在诊断中报告；Runtime 启动/快照加载时校验所需 `gateway` target 适配器/能力是否已安装就绪，缺失时对应供应商/能力标记不可用并明确诊断，不静默降级。插件包不需要 Comlino Extension 四文件；平台自身扩展（`nm-console`/`nm-runtime`）仍按 Comlino Extension 生命周期运行。
7. **运行时最小依赖**：插件体系不引入额外中间件；插件加载、配置、状态、诊断全部使用数据库（SQLite/MySQL/PostgreSQL）+ 本地文件。

## 2. 插件包规范（Function Plugin Package）

```text
plugins/
├── README.md
├── providers/                               # 供应商类插件（插件包可含多个供应商模板/适配器）
│   ├── default-providers/                   # 官方默认供应商库（示例）
│   │   ├── manifest.yaml                    # 唯一 manifest 描述文件（必需；YAML，不使用 JSON）
│   │   ├── index.js                         # 入口：导出标准函数（纯数据插件可省略）
│   │   ├── schemas/                         # 标准 Schema（config/input/output，YAML 文件，可选）
│   │   └── providers/                       # 内部拆分：每供应商模板/适配器一文件（最小模块原则）
│   └── subscription-oauth/                  # 特殊授权型供应商插件示例
├── tools/                                   # 工具/技能类插件（示例清单，按实际价值确定）
│   ├── web-search/
│   │   ├── manifest.yaml
│   │   ├── index.js
│   │   └── schemas/
│   ├── privacy-search/
│   ├── mcp-connector/                       # 通用 MCP 接入插件（可配置多个 MCP Server）
│   └── prompt-skills/                       # 提示词技能主题包：每 skill 一文件，入口聚合
├── monitors/                                # 监控类插件（Observer/导出/告警扩展）
└── middleware/                              # 中间件类插件（脱敏/提示词/请求变换等）
```

### 2.1 `manifest.yaml`（唯一必需描述文件，YAML）

**每个插件只有一个 `manifest.yaml`**（YAML 格式，不使用 JSON）；插件所有元数据、能力声明、配置/授权描述、输入/输出 Schema 引用都在这里，宿主用标准 manifest schema 校验其结构。符合标准 manifest 结构 + 标准函数签名的目录/包即可被加载为插件，不需要代码生成/SDK/宿主依赖。

```yaml
apiVersion: 1
id: web-search
name: Web Search
description: 基于外部搜索服务提供 web.search 工具
version: 1.0.0
targets: [console, gateway]      # console=管理面宿主；gateway=数据面 Runtime 宿主
entry: ./index.mjs
configSchema: ./schemas/config.yaml
setup:
  - key: endpoint
    label: 服务地址
    type: url
    required: true
  - key: apiKey
    label: API Key
    type: secret
    required: true
auth:
  type: api_key
  verifyHandler: verifyCredential
capabilities:
  tools:
    - id: web.search
      title: Web Search
      description: 搜索互联网并返回结果
      handler: search
      inputSchema: ./schemas/web-search.input.yaml
      outputSchema: ./schemas/web-search.output.yaml
      timeoutMs: 30000
```

- `schema` 使用标准 JSON Schema 语义、以 YAML 内联对象或 `./schemas/*.yaml` 文件表达（`$ref`/内联均可）；不要求任何 `.json` 文件。
- 纯声明插件（如只提供供应商模板/提示词技能数据）可省略 `entry` 与函数；提供函数能力的插件才需要 `entry` 导出对应函数。
- 未知字段默认校验失败；Schema 校验不通过则拒绝加载并给出诊断。
- **v1 不支持 `ui`/页面/插槽字段**：v1 meta-schema 未声明 `ui`，出现即校验失败；插件 UI/页面/插槽作为 v2 规划（见 §7）。

描述文件字段约定：

| 字段 | 说明 |
| --- | --- |
| `apiVersion` | 插件契约版本（当前 `1`）；不兼容版本宿主拒绝加载 |
| `id` / `name` / `version` / `description` | 元数据；`id` 全局唯一（小写 kebab/dotted），重名加载失败；`version` 严格 SemVer |
| `targets` | **必需**，非空数组，枚举 `console` / `gateway`（产品宿主名，分别对应管理面宿主 `apps/console` 与数据面 Runtime 宿主；与 Comlino 平台扩展的 realm target `admin`≈console、`standalone`≈gateway 对应但不混用命名）；`console` 表示由管理面宿主加载、`gateway` 表示由 `apps/gateway` 独立或 `apps/console` 内嵌 runtime 加载；宿主按自身类型过滤，能力声明若依赖数据面（`providers.adapters`/`monitors`/`middleware`）必须包含 `gateway` |
| `entry` | 可选 ESM 入口文件（相对路径），导出标准函数；有函数能力时必需；可用 `.js`/`.mjs`（TS 需自行编译为 JS）；数据型插件可省略；按 `targets` 过滤后的宿主加载 |
| `capabilities` | 按四类能力声明（`providers` / `tools`+`promptSkills` / `monitors` / `middleware` 任意组合）；每项声明函数名与输入/输出 Schema 或纯数据定义 |
| `configSchema` | 可选标准 Schema（YAML），校验插件运行配置；可内联或引用 `./schemas/*.yaml`；缺失时按空对象处理 |
| `setup` | 可选配置表单元数据（text/password/secret/select/switch/number/url 等），由宿主渲染；非敏感值写 `nm_plugin_instance.config_json`，secret 只存密文/引用 |
| `auth` | 可选授权描述（`api_key`/`oauth2`/`device_code`/`custom` 及可选标准函数名，如 `verifyHandler`/`refreshHandler`）；宿主负责回调、state/PKCE、Token 加密存储与刷新调度 |
| `timeoutMs` / `priority` 等 | 能力级执行参数（有界范围由宿主校验） |
| `ui` | **v1 不接受**（v2 规划：可选页面/插槽声明；见 §7） |

- 描述文件固定为 `manifest.yaml`（YAML，不用 JSON）；Schema 采用标准 JSON Schema 语义、以 YAML 表达；不强制 Zod 或任何 SDK；可选用 `schemas/*.yaml` 拆文件引用。

**版本化 meta-schema 与校验规则**（“符合标准结构即可扩展”的落地基础）：

- meta-schema：`packages/nm-core/src/plugin/schema/plugin-manifest.v1.schema.yaml`（标准 JSON Schema 语义的 YAML 文件），按 `apiVersion` 版本化；宿主加载 manifest 前先按对应版本 meta-schema 严格校验。
- 严格模式：`additionalProperties: false`（未知字段拒绝）；必填 `apiVersion/id/name/version/targets`；`version` 严格 SemVer；`id` 小写 kebab/dotted 且全局唯一；能力 id/code 同类全局唯一；`targets` 非空且仅允许枚举值；`auth.type` 枚举受控；`timeoutMs` 有界范围。
- 能力约束：声明 `handler`/`listHandler`/`invokeHandler`/`render`/hook 函数名的插件必须提供 `entry` 且导出同名函数；纯数据插件（仅 `providers.templates`/`promptSkills` 静态声明）可无 `entry` 与函数；仅数据能力不得声明函数名；`providers.adapters`/`monitors`/`middleware` 与 `targets` 必须包含 `gateway`（工具可在 console 与/或 gateway 声明）。
- 路径约束：`entry` 与所有 `./schemas/*`、模板引用必须为包内相对路径 `./`，拒绝绝对路径、反斜杠、`..` 穿越与 symlink 逃逸；所有被引用文件纳入插件制品摘要（sha256）。
- 兼容规则：`apiVersion` 为整数；宿主仅加载已支持版本；破坏性变更必须提升 `apiVersion` 并保留旧版解析器（或明确拒绝旧版）；同一版本只做兼容性补充，旧宿主遇到未知字段按严格模式拒绝。
- 校验失败：拒绝加载，返回脱敏诊断（字段路径/规则），不注册任何能力；meta-schema 自身纳入契约测试。
- 一个插件可声明多个同类能力（如默认供应商插件含多个模板/适配器）；每个能力/供应商定义单独文件，`manifest.yaml` 负责聚合声明（遵循 [12 开发规范 3.1](./12-development-standards.md#31-文件与模块粒度最小模块原则)）。
- 插件包不要求 `extension.yaml`、`resource-catalog.yaml`、`pactor.module.json`；这些是平台自身 Comlino 扩展/@comlino 的格式，不是插件作者契约。插件权限使用宿主静态声明的固定资源码（`nexmux.console.plugin:view`/`nexmux.console.plugin:manage`、`nexmux.console.tool:view`/`nexmux.console.tool:invoke`；运行时工具调用按 AppKey/client 配置），不按插件动态追加资源码（Comlino 资源目录在启动收集期冻结）。

### 2.2 标准函数定义

入口模块按 `manifest.yaml` 中 `handler`/函数名导出函数（同步或 async 均可，宿主统一 Promise 化）：

```ts
type PluginFunction<Input = unknown, Output = unknown> =
  (input: Input, ctx: PluginContext) => Output | Promise<Output>

interface PluginContext {
  readonly config: Readonly<Record<string, unknown>>   // 已按 configSchema 校验
  readonly secrets: { get(name: string): Promise<string | undefined> } // 仅声明的 secret/auth 键
  readonly log: { debug/info/warn/error(message: string, meta?: Record<string, unknown>): void }
  readonly signal: AbortSignal                         // 超时/客户端取消/插件卸载时取消
  readonly plugin: { id: string; version: string; instanceId: string }
  readonly state: Map<string, unknown>                 // 本次插件实例私有状态（activate/deactivate 共享）
}
```

- **输入/输出只用 JSON-like 普通数据**（对象/数组/字符串/数字/布尔/null）；不使用类实例、宿主对象、流对象；大对象受宿主大小上限约束。
- **校验**：宿主在调用前按 `inputSchema` 校验入参，调用后按 `outputSchema` 校验返回值；校验失败按插件错误记录诊断，不进入核心逻辑。
- **取消/超时**：函数必须尊重 `ctx.signal`；宿主按能力 `timeoutMs` 与请求取消信号中断；不得吞掉取消错误后继续执行。
- **错误**：抛出普通 `Error`（可选 `code` 字符串属性）；宿主统一映射为插件错误/上游错误，不泄漏密钥与内部路径。
- **生命周期（可选标准导出）**：`activate(ctx)` 在插件启用/加载时调用一次（建立连接、读取 `ctx.config`/`ctx.secrets`、初始化 `ctx.state`）；`deactivate(ctx)` 在停用/卸载/进程关闭时调用（关闭连接、清理定时器/监听器）。无状态插件可省略两者；函数内不得自行 `setInterval`/监听不清理。
- **禁止**：插件不依赖/不 import `@nexmux/*`、`@comlino/*`、Cordis、宿主内部模块；不直接访问数据库/仓储/其他插件状态；不读取未在 `auth`/`setup` 声明的密钥；函数内不得依赖宿主环境之外的全局单例。
- **可选 SDK**：`@nexmux/plugin-sdk` 仅作可选开发辅助（TS 类型、本地 manifest meta-schema/标准 Schema 校验/mock 运行）；不使用它也可按纯 JS + `manifest.yaml` + YAML 标准 Schema 直接交付，宿主运行时不依赖该包。

## 3. 宿主内部封装（Cordis Adapter）

宿主内部仍采用 Cordis 插件模式：宿主将 `manifest.yaml` 转换/封装为一个**轻量内部扩展**（仅声明 + 函数适配 + 注册/清理钩子的 `PluginExtensionDescriptor` / Cordis Component；不是 Comlino 外部扩展包，也不生成四文件），不要求插件代码知道 Cordis：

```text
插件包（manifest.yaml + 可选标准函数 + Schema 文件/内联描述）
   │  PluginManager 安装/启用（本地目录/npm/git/tgz）
   ▼
PluginLoader（宿主 nm-core/nm-runtime）
   ├─ 校验 config/plugins.lock.yaml 中 id/version/digest/targets 与本地插件一致，宿主 target 匹配
   ├─ 解析 manifest.yaml（YAML）并按版本化 meta-schema（plugin-manifest.v1.schema.yaml）严格校验结构/版本/唯一 id/targets/能力约束
   ├─ 校验能力声明/内联或引用标准 Schema/入口文件/导出函数名/函数签名（纯数据插件无需 entry）
   ├─ 校验路径约束/制品摘要/可选签名；校验依赖（Node/平台兼容；插件自身 npm 依赖仅在其包内）
   └─ 解析配置/授权实例（nm_plugin_instance 含 plugin_version/artifact_digest + SecretStore）
   ▼
FunctionPluginAdapter（Cordis Component，宿主内部实现）
   ├─ provide/inject 真实 Cordis 服务；创建插件实例上下文（config/secrets/log/signal/state）
   ├─ 调用 activate(ctx)；注册到内部 registry；disposer 调用 deactivate(ctx) 并注销
   ├─ 包装每个函数：入参 Schema 校验 → ctx 注入 → 超时/取消 → 出参校验 → 出错隔离/计数/日志脱敏
   └─ 配置/授权变化：重建/刷新该插件 Component（不热替换已加载 JS 代码，进程重启或重新加载生效）
   ▼
内部 Cordis 注册表/服务（插件消费者无感）
   providers: providerAdapters / providerTemplates
   tools:     tools / promptSkills
   monitors:  monitors / observers / metrics
   middleware: middleware hooks（优先级/阶段隔离）
```

| 机制 | 实现（宿主内部） |
| --- | --- |
| 交付/安装 | 插件包目录（`manifest.yaml` + 可选 JS/Schema 数据）安装到内容摘要寻址、不可变的宿主插件目录；支持本地目录、NPM、Git 固定 tag、tgz；`config/plugins.lock.yaml` 记录 id/version/digest/targets/source 并在各节点启动/加载时校验；宿主校验 meta-schema/标准 Schema/路径/摘要/可选签名；**不要求 Comlino Extension**；插件包与平台扩展分离；版本/摘要不一致时诊断并拒绝静默使用 |
| 内部装配 | `FunctionPluginAdapter` 作为 Cordis Component 装配；`inject`/`provides` 仅宿主内部声明；每个插件独立 disposer；插件无 Cordis 依赖 |
| 配置与初始化 | 宿主按 `configSchema` + `setup` 在插件中心渲染表单（Pactor Form/Field 通用宿主页面）；保存 `nm_plugin_instance.config_json`；状态 `NEEDS_CONFIG → READY` |
| 授权 | 宿主统一处理 `auth`：API Key 校验/加密、OAuth2 授权码+PKCE/设备码回调/Token 刷新/断开；Token 只存 SecretStore/加密列；OAuth 一次性签名 state 与 PKCE verifier 加密存 `nm_plugin_instance.auth_json.pendingAuth`（TTL 10 分钟、每实例单流程、共享 DB、多实例安全、回调事务消费）；插件通过 `ctx.secrets.get()` 获取声明键 |
| 资源与权限 | 使用宿主静态声明的固定资源码（`nexmux.console.plugin:view`/`manage`、`nexmux.console.tool:view`/`invoke` 等，启动收集期注册并冻结，不按插件动态追加）；插件管理/工具调用按宿主资源码校验；运行时工具调用按 AppKey/client 配置授权；插件不能绕过鉴权/限流/计费/审计 |
| 运行时上下文 | 宿主注入最小 `ctx`（config/secrets/log/signal/state/plugin）；`metrics`/`tracer` 由宿主在包装层记录调用次数/耗时/错误；插件不直接触达宿主内部服务 |
| 生命周期与清理 | 插件启用/停用/卸载、配置授权变更、进程退出由宿主 Component disposer 调用 `deactivate(ctx)` 并清理注册项；插件代码不热替换（安装/升级后重启或重载适配器） |
| 诊断 | 宿主记录 manifest/版本/digest/targets、节点一致性与 lock 漂移、导出的函数列表、调用次数/成功/失败/超时/丢弃、配置/授权状态、最近脱敏错误；`/api/d/plugins/:id/diagnostics` 只读展示；Runtime 缺失 gateway 适配器时报告明确诊断并标记不可用 |
| 安全边界 | 插件为受信进程内 JS 代码（非沙箱）；宿主做标准 Schema 校验/超时/取消/错误隔离/密钥最小暴露/审计/路径与摘要校验；恶意代码不能靠宿主沙箱防御，生产安装需签名/lock/来源校验；插件代码不热替换 |

**为什么这样分层**：

- 插件作者只依赖语言标准与 YAML/JS 数据文件，升级/独立开发/单测成本低，不绑定 Cordis/Comlino/Nexmux 版本；
- 宿主内部继续享受 Cordis 生命周期、依赖注入、清理与注册表一致性，不重复造框架；
- 插件能力可被宿主统一包装（Schema 校验、超时、取消、配置、Secrets、指标、权限），核心调用方看到的仍是稳定内部契约；
- 不改动核心业务代码即可安装/卸载/替换插件；删除 `plugins/` 全部插件不影响核心运行。

## 4. 四类能力函数契约

所有能力声明在 `manifest.yaml` 的 `capabilities` 中；函数导出在 `entry` 模块（纯数据插件可无）；输入/输出均为普通 JSON-like 数据（YAML/JSON 值类型）+ `PluginContext`。能力支持范围受 `targets` 约束（依赖数据面的 `providers.adapters`/`monitors`/`middleware` 必须声明 `gateway` target；`providers.templates` 供 Console 创建供应商模板需 `console`，需要 Runtime 解析模板/适配器时同时声明 `gateway`）。

### 4.1 供应商（`capabilities.providers`）

一个插件可声明多个模板（`templates[]`，纯数据）与多个适配器（`adapters[]`，函数映射）：

```yaml
capabilities:
  providers:
    adapters:
      - id: openai-chat
        protocols: [openai-chat]
        handlers:
          prepareRequest: prepareProviderRequest
          listModels: listProviderModels
          testConnection: testProviderConnection
    templates:
      - code: openai
        name: OpenAI
        category: vendor
        adapterId: openai-chat
        protocol: openai-chat
        baseUrl: https://api.openai.com/v1
        auth: { type: api_key }
        defaultModels:
          - upstreamModelId: gpt-4o
            modelFamily: "openai:gpt-4o"
            contextWindow: 128000
```

- 模板字段与之前 `ProviderTemplateDefinition` 一致（code/name/description/category/icon/docsUrl/adapterId/protocol/baseUrl/auth/defaultModels/defaultAdvanced/order/tags）；纯 YAML 数据，不执行代码；模板只存在插件注册表，不建表不写库。
- 适配器函数标准签名（全部可选；不导出则宿主使用内置协议适配器行为）：
  - `prepareRequest(input: UpstreamRequestInput, ctx): Promise<UpstreamRequestPatch | void>`
  - `listModels(input: { provider; credential; signal }, ctx): Promise<UpstreamModel[]>`
  - `testConnection(input: { provider; credential; signal }, ctx): Promise<ConnectionTestResult>`
  - `refreshCredential(input: { provider; credential; signal }, ctx): Promise<CredentialPatch | void>`
  - `quotaProbe(input: { provider; credential; signal }, ctx): Promise<UpstreamQuotaSnapshot | void>`
- 常见厂商模板复用宿主内置协议适配器（`openai-chat`/`openai-responses`/`anthropic-messages`/`gemini`/`openai-compatible` 等）；仅特殊签名/鉴权/目录行为才在插件中提供 `adapters` 函数。
- `id`/`code` 全局唯一；标准厂商 code 由官方 `default-providers` 占用，第三方使用自有前缀；冲突宿主拒绝加载。模板升级不改写已有供应商实例，用户创建时复制默认值到 `nm_provider`（`source_template`）与可选 `nm_provider_model`。

**已落地的标准 `adapters` 导出（阶段 3A-4）**：入口模块导出 `adapters(context)`，返回适配器数组，每项 `{ id, protocols[], upstreamProtocol?, prepareRequest?(input, context) }`。`upstreamProtocol` 取内置 `openai-chat` / `openai-responses` / `anthropic-messages` / `gemini`（默认 `openai-chat`），决定补丁后的编解码协议；`input` 含 `protocol`（适配器查找键）、`operation`、`provider`（不含凭证密钥）、`credential.secret`、`upstreamProtocol` 与内置构建的 `request{url,headers,body}`；`prepareRequest` 返回可选补丁 `{ url?, headers?, removeHeaders?, query?, body? }`。宿主对补丁做字段校验、5 秒超时与错误脱敏，失败映射为上游适配器错误。模板 YAML 可通过 `adapterId` 绑定适配器（未声明时按 `protocol` 查找）；创建供应商时写入 `advanced.adapterId`，Runtime 按适配器 id/protocol 解析并优先调用插件适配器；插件停用/卸载后引用非内置 `adapterId` 的供应商不静默降级，`GET /api/d/provider-diagnostics` 输出不可用诊断。`plugins/default-providers` 已通过该契约提供 `azure-openai`（`api-key` 头部鉴权）适配器与 `azure` 模板绑定；其余 96 个模板复用内置协议。

### 4.2 工具 / 技能（`capabilities.tools` / `capabilities.promptSkills`）

```yaml
capabilities:
  tools:
    - id: web.search
      title: Web Search
      description: 搜索互联网
      handler: search
      inputSchema: ./schemas/web-search.input.yaml
      outputSchema: ./schemas/web-search.output.yaml
  promptSkills:
    - id: code-review
      title: 代码审查
      description: 按审查清单检查代码
      template: ./prompts/code-review.md
      variablesSchema: ./schemas/code-review.vars.yaml
      models: ["*"]
      tools: [web.search]
```

- **Tool handler**：`handler(input, ctx): Promise<output>`；输入/输出按 Schema 校验；每个工具一个函数入口/文件，插件可含多个相关工具但不把大量定义堆在一个文件（或使用 `handler` 指向独立文件导出；`manifest.yaml` 只声明）。
- **PromptSkill**：以声明式模板/变量 Schema 为主（`template` 指向文本/Markdown 文件，可带 `{{var}}` 变量；`variablesSchema` 校验变量；`models` 适用型号；`tools` 可绑定工具）；需要动态渲染时可声明 `render` 函数 `render(input, ctx) => string`；每技能一文件，按主题组成插件包，不按单条提示词建插件。
- **MCP 接入（仍属于工具/技能类，不是独立类型）**：MCP 插件不内置在核心；`mcp-connector` 等插件声明动态工具或函数，在 `activate(ctx)`/`list` 函数中连接 MCP Server（stdio / HTTP+SSE / Streamable HTTP、鉴权、重连、清理），向宿主返回 MCP tools/prompts 的描述列表，再由宿主统一注册到 tools/promptSkills：
  ```yaml
  capabilities:
    tools:
      - id: mcp
        dynamic: true
        title: MCP Tools
        listHandler: listMcpTools
        invokeHandler: invokeMcpTool
    promptSkills:
      - id: mcp-prompts
        dynamic: true
        listHandler: listMcpPrompts
  ```
  - 标准动态函数：`listHandler(input, ctx): Promise<Array<{ id, title?, description?, inputSchema, outputSchema?, template? }>>`；`invokeHandler({ toolId, arguments }, ctx): Promise<output>`；宿主校验返回描述、加上 `<pluginId>.<server>.<name>` 命名空间并注册；配置/授权变更或周期刷新时重新调用 `listHandler`。
  - MCP Server 配置（命令/URL/认证）通过 `manifest.yaml` 的 `setup`/`configSchema` 声明并写 `nm_plugin_instance`；令牌走 `auth`/SecretStore；插件 `deactivate(ctx)` 关闭连接/进程；执行沿用统一超时/取消/并发/权限/配额/审计/脱敏。具体 MCP Server 仅在需要特殊鉴权、精选工具集合或领域提示词时才独立成插件，不逐个 MCP Server 建包。
- 搜索插件（`web-search`、`privacy-search`）就是普通工具插件，不是独立类型。
- 所有工具/技能/插件由宿主插件中心管理；停用/卸载后对应能力自动注销，核心继续运行。
- **阶段 3C-1 已落地实现**：
  - `PluginHost` 递归发现 `plugins/` 下任意层级包含 `manifest.yaml` 的插件目录（遇到 manifest 不再下钻；`scripts/lock-plugins.mjs` 同步）；因此 `plugins/tools/<name>/` 作为独立插件包加载，`plugins/tools/` 本身只是容器目录。
  - 插件模块标准导出新增 `promptSkills(context)`，返回 `{ name, title?, description?, template? | render?, inputSchema?/variablesSchema?, models?, tools? }[]`；`PluginHost.promptSkills()` 暴露 `kind:'promptSkill'` 描述，`renderPromptSkill(name, variables)` 校验变量后渲染模板（`{{var}}`）或调用动态 `render`；停用/错误插件自动下架、禁用后调用工具/渲染技能返回 NOT_FOUND。
  - 管理面 `/api/d/tools` 同时返回工具（`kind:'tool'`）与提示词技能（`kind:'promptSkill'`）；`POST /api/d/prompt-skills/:name/render` 提供渲染；工具/技能全部来自插件注册表，空 `plugins/` 时均为空。
  - 官方工具插件：`plugins/tools/builtin`（`tools`：`current_time`/`json_format`/`text_stats`）、`plugins/tools/web-search`（`web_search`，Tavily/Brave/SearXNG，API Key 授权）、`plugins/tools/privacy-search`（`privacy_search`，SearXNG/DuckDuckGo，可选 API Key）、`plugins/tools/prompt-skills`（`prompts/*.md` 一技能一文件，入口聚合，`enabledSkills` 过滤）、`plugins/tools/mcp-connector`（`servers` 配置与 API Key 授权；基于 Streamable HTTP JSON-RPC/SSE 的 `tools/list`/`tools/call`/`prompts/list`/`prompts/get` 动态映射为 `mcp_<server>_<name>` 工具与提示词技能；当前实现覆盖 HTTP/SSE，stdio 传输未在本次范围）。
  - 插件内代码按“一工具/一技能一文件”拆分：`web-search/tools/web-search.mjs`、`privacy-search/tools/privacy-search.mjs`、`prompt-skills/prompts/*.md`、`mcp-connector/lib/mcp-client.mjs`；各 `plugin.mjs` 仅聚合导出标准函数。
  - 同步修复 `validateJsonSchema` 未识别 `type:'array'` 的问题（`tools`/`promptSkills` schema 使用数组类型）。

**阶段 3C-2 已落地插件生命周期（`PluginInstaller`）**：

- 来源：`local` 目录仅允许 realpath 位于白名单 `installRoots`（或 env `NEXMUX_PLUGIN_INSTALL_ROOTS`，默认 `pluginsDir`）内；`npm` 仅允许精确语义化版本（拒绝 `^/~/*/latest`）；`git` 仅允许 https/ssh/git@ 仓库 + 固定 commit sha（7-40 位）或版本 tag（拒绝 `main/HEAD` 等浮动 ref）；npm 通过 `npm pack` + `tar` 解包，git 通过 `git clone --depth 1 --branch <ref>`。
- 安装/升级：校验 manifest（id 字符集/name/version/entry 在目录内存在），计算目录摘要；制品复制到 `pluginsDir/.artifacts/<sha256>/` 内容寻址目录（同摘要复用），活动目录写入 `pluginsDir/<id>`（升级复用既有目录），原子重写 `plugins.lock.yaml`（含全部发现插件，按 id 排序）并清理无引用制品；重复安装同版本同摘要返回 `unchanged`、`restartRequired=false`。
- 卸载：删除活动目录、重写 lock、清理无引用制品，并由 runtime 服务删除 `nm_plugin_instance` 中该插件全部实例记录（含加密密钥/授权）；管理面另有 `POST /api/d/plugins/reload` 重新加载插件（Node ESM import 以 `?v=<digest>` 绕过模块缓存，确保同进程换版生效）。
- 多节点漂移：`PluginHost.lockDiagnostics()` 对比载入插件与 lock，输出 `MATCH/MISMATCH/MISSING/UNLOCKED` 与 `drift[]`，暴露 `GET /api/d/plugins/lock`（`plugin:view`）；插件摘要不一致时加载仍置 `ERROR` 并跳过。
- 启停：`PluginHost.setStatus` 写 `nm_plugin_instance.status` 并记录 `updated_by=actorId`（通过按 actor 构造的 DataRepository），管理端点声明 `audit: { action: 'nexmux.plugin.enable|disable|install|upgrade|uninstall|reload' }` 由框架统一落审计；生命周期写接口全部要求 `nexmux.console.plugin:manage`（viewer 只读 403）。
- 管理端接口：`POST /api/d/plugins/install`、`POST /api/d/plugins/:id/upgrade`、`POST /api/d/plugins/:id/uninstall`、`POST /api/d/plugins/reload`、`GET /api/d/plugins/lock`（详见 04 文档）。
- 测试：`plugin-installer.test.ts` 覆盖安装/升级/重启/重载/卸载/锁漂移/未入锁/白名单越界/固定版本校验/升级 id 冲突；console 端点与 console-app 权限矩阵测试覆盖 viewer 403、管理员 lock 诊断与非法安装路径拒绝。

**阶段 3C-3 已落地完整授权流程**：

- OAuth2 授权码 + PKCE（S256）：`PluginHost.startOAuth` 生成一次性 state、code_verifier/code_challenge、nonce、redirectUri，TTL 10 分钟；`PluginInstanceService.setPendingAuth` 使用 `CredentialCipher` 加密整个 pending 载荷存入 `nm_plugin_instance.auth_json.pendingAuth = { cipher, expiresAt, method }` 并置 `AUTHORIZING`（重开覆盖旧流程，多实例共享 DB）。`completeOAuth` 通过 `consumePendingAuth` 校验 state/method/过期：state 不匹配不消费、过期自动清除并返回 `PLUGIN_AUTH_EXPIRED`、成功后单次消费并以 `code_verifier` 换 Token；Token 加密写入 `secret_cipher_json`，明文不出现在 API/日志/DB。
- 设备码：`startOAuth({ method:'device_code' })` 调用 `deviceAuthorizeUrl` 保存加密 `device_code`，返回 `user_code/verification_uri/interval/expiresAt`；`pollDeviceCode` 支持 `authorization_pending` / `slow_down`（增加 interval）/ 成功 / `access_denied` / `expired_token` / 过期清理 / 成功后单次清除 pending。
- Refresh/Revoke：`refreshAuth` 使用加密保存的 refreshToken 调 `refreshUrl/tokenUrl` 更新 Token 与 `expiresAt/refreshedAt`，失败置 `ERROR`；`revokeAuth` 尽力调用 `revokeUrl`，随后清除 access/refresh/id token（保留 clientSecret），auth 置空、状态 `NEEDS_AUTH`、注销工具/技能能力。
- API Key 轮换：`rotateApiKey` 覆盖加密保存新 key，`auth.hint` 仅后四位，返回描述不含明文；空 key 拒绝。
- 管理端点：`POST /api/d/plugins/:id/oauth/start`、`/oauth/callback`、`/oauth/poll`、`/refresh`、`/revoke`、`/api-key/rotate`（均 `plugin:manage` + 框架审计，详见 04）；viewer 只读用户全部 403。
- 测试：`plugin-oauth.test.ts` 覆盖 PKCE 校验、pendingAuth 加密落库、过期、state 不匹配不消费、重放拒绝、多实例共享 DB 跨节点回调、设备码 pending/slow_down/成功/过期/拒绝、refresh/revoke/API Key 轮换；console 端点与 console-app 权限矩阵补充断言。

**阶段 3C-4 已落地 Hook 隔离与插件中心**：

- Hook 隔离：`PluginHost` 新增 `hooks(context)` 标准导出（`{ kind: 'monitor'|'middleware', event, name?, priority?, handler }`），并提供 `hooks()` 列表与 `runHooks(kind, event, input)` 隔离执行器；同时工具 handler、Provider 适配器 `prepareRequest`、Prompt 技能 `render` 全部经由统一 `runIsolatedHook` 执行。
  - 超时：工具/技能/监控/中间件 hook 默认 `hookTimeoutMs=10s`（可配），Provider 适配器沿用 `adapterTimeoutMs=5s`；超时抛出带类型错误码（`PLUGIN_HOOK_TIMEOUT` / `PLUGIN_ADAPTER_TIMEOUT`）并由调用方映射，不阻塞核心链路。
  - 异常隔离：`runHooks` 捕获每个 hook 的超时/异常并返回逐项 `{ pluginId, kind, event, name, ok, result?, error?, durationMs }`，单个 hook 失败不影响同批其他 hook（按 priority 降序执行）与工具/模型调用；错误文本对插件 secrets 脱敏。
  - 熔断禁用：按 `pluginId:hookKey` 统计失败/超时，连续失败达到 `hookFailureThreshold`（默认 5）打开熔断并记录 `openedAt/circuitOpenUntil`（冷却 `hookCooldownMs` 默认 30s）；熔断期间调用立即拒绝（`PLUGIN_HOOK_CIRCUIT_OPEN`，计入 `rejections`）且 `runHooks` 返回 ok=false 不抛错；冷却后可半开重试，成功恢复；提供 `hookStats(pluginId?)` 与 `resetHookCircuit()` 运维恢复接口，诊断响应包含 `hooks[]` 与 `hookStats[]`。
  - 测试：`hooks.test.ts` 覆盖 monitor/middleware 异常/超时隔离、priority 顺序、故障不影响核心工具、工具超时与熔断、健康工具不受影响；`provider-adapters.test.ts` 覆盖适配器失败熔断。
- 插件中心页面：Pactor 页面 `packages/nm-console/src/pages/system/plugin-center.yaml`（`/plugins`，资源 `nexmux.console.plugin:view`）与 `plugin-diagnostics.yaml`（`/plugins/:id`，资源 `nexmux.console.plugin:view`），客户端组件 `PluginCenter` / `PluginDiagnostics`（`src/client/shared/components/plugin-center.tsx`）。v2 重构为「概览指标 + 已安装插件 / 工具与 Prompt 技能 / Lock 与安装」三标签页：插件卡片展示状态/版本/digest/能力计数/授权状态/密钥数；配置与授权收进侧边抽屉（配置、授权两个子标签，按 `setupSchemas` 动态渲染并支持 API Key、OAuth2 授权码/设备码、轮换/刷新/吊销）；安装/升级使用来源选择弹窗；卸载确认与工具/Prompt 调试使用弹窗；所有写操作走 CSRF fetch 并由 `plugin:manage` 控制；诊断页展示版本/digest/lock/能力/Hook 统计/脱敏实例状态；sitemap 同步包含两页。

### 4.3 监控（`capabilities.monitors`）

```yaml
capabilities:
  monitors:
    - id: latency-insights
      handlers:
        onUsage: recordUsage
        collect: collectMetrics
        healthCheck: healthCheck
        evaluateAlerts: evaluateAlerts
      intervalMs: 15000
```

- 标准函数（均可选，纯数据输入/输出）：
  - `onUsage(row: UsageRow, ctx): Promise<void>`（宿主异步有界队列调用，不可阻塞请求，丢弃有计数）
  - `collect(input: MonitorInput, ctx): Promise<MetricSample[] | void>`（周期采集，返回指标样本由宿主校验指标名/标签白名单）
  - `healthCheck(input, ctx): Promise<HealthResult>`
  - `evaluateAlerts(input, ctx): Promise<AlertCandidate[]>`
- 监控数据统一走 `UsageEvent`/`nm_request_log`/`nm_metric_aggregate` 口径，不新建插件私有监控表；导出/外部平台地址/Token 由 `setup`/`auth` 配置；插件不得阻塞请求，异常/超时隔离计数。

### 4.4 中间件（`capabilities.middleware`）

```yaml
capabilities:
  middleware:
    - name: privacy/pii-masking
      priority: 100
      hooks:
        onRequest: onRequest
        onUpstreamRequest: onUpstreamRequest
        onStreamEvent: onStreamEvent
        onResponse: onResponse
        onUsage: onUsage
```

- 标准 hook 函数 `hook(input, ctx): Promise<output | void>`（每个 hook 输入输出为纯数据对象/修改补丁）：
  - `onRequest`（请求上下文/输入改写/拒绝）、`onUpstreamRequest`（上游请求封装/加密/头/体补丁）、`onStreamEvent`（流事件解包/脱敏/结构调整）、`onResponse`（响应解包/脱敏/改写）、`onUsage`（只读观测）；
  - 每阶段超时/隔离/fail-open 可配；显式 reject 生效并记录审计/日志；`ctx.state` 在阶段间共享；中间件不能读取/修改底层密钥（凭据解析在宿主核心受控层，插件只操作业务字段/文本）。
- 核心管线固定阶段（鉴权/限流/路由/协议/计费）与插件中间件分开，插件按 `priority` 执行；`name` 需带命名空间避免覆盖；插件不得绕过鉴权/限流/计费/审计。

## 5. 安装后配置、授权与插件中心

- **配置**：`manifest.yaml` 的 `configSchema`（标准 Schema，YAML 表达）校验配置；`setup` 仅提供表单元数据（label/type/options/default/required/secret），宿主自动渲染表单（Pactor Form/Field 宿主页面）；非敏感配置写 `nm_plugin_instance.config_json`，secret 字段只存密文/引用，响应只显示掩码或已配置标记。
- **授权**：
  - `api_key`：宿主保存密文；插件可导出 `verifyHandler({ secret, config }, ctx): Promise<{ ok: boolean; message?; account? }>` 做连通性校验；宿主写审计。
  - `oauth2`（授权码+PKCE）/ `device_code`：宿主负责授权 URL/state/PKCE/回调/Token 换取与刷新调度（插件导出可选 `exchangeHandler`/`refreshHandler` 处理非标准端点差异）；Token 加密存框架 SecretStore/加密列；`auth_json` 只存状态/账号/过期时间/scope 及 `pendingAuth`（一次性签名 state 摘要、nonce、加密 PKCE verifier、`expiresAt`，TTL 10 分钟，每实例仅一个进行中流程，新授权覆盖旧流程）；回调校验 state/绑定 operator+实例/未过期，事务性消费 `pendingAuth`（清除）后再换取 Token；防 CSRF/重定向白名单；多实例共享 DB；过期 pendingAuth 由 `retention-cleanup` 清理。
  - `custom`：插件声明自定义授权流程编码；宿主提供通用回调端点与存储封装（v1 仅宿主内置表单/回调；插件自定义页面组件承载交互为 v2，组件不触达宿主内部）。
- **状态机**：`INSTALLED → NEEDS_CONFIG → NEEDS_AUTH → AUTHORIZING → READY / ERROR`；未 `READY` 的插件不注册运行时能力（不按插件配置降级）。
- **插件中心页面（平台内置宿主页面）** `/console/plugins`：三标签页（已安装插件 / 工具与 Prompt 技能 / Lock 与安装）+ 顶部概览；插件卡片展示状态/版本/来源/能力计数，配置与授权在侧边抽屉完成，安装/升级/卸载与调试均通过弹窗，lock 漂移与条目独立展示；插件中心本身是核心页面，不依赖任何插件。
- **API**（见 04）：插件列表/详情、实例配置读写、测试、授权发起/回调/轮询/刷新/断开、诊断；状态落 `nm_plugin_instance`，不新增插件私有配置/授权表。

## 6. 插件管理与宿主接口

### 6.1 宿主内部模块（不要求插件依赖）

- `nm-core/src/plugin/`：定义 `PluginManifest`、`PluginContext`、四类能力函数契约类型、标准 Schema（JSON Schema 语义/YAML）校验约定、`schema/plugin-manifest.v1.schema.yaml` 版本化 meta-schema、`PluginManager`/`PluginLoader` 契约（不依赖 Cordis 类型暴露给插件作者）。
- `nm-core`/`nm-runtime` 内部：`FunctionPluginAdapter`（Cordis Component）负责实例化、生命周期、注册/注销；`providerAdapters`/`providerTemplates`/`tools`/`promptSkills`/`monitors`/`middleware` 内部注册表仍按内部 Cordis 服务发布。
- `nm-console`：插件中心/配置/授权/诊断端点与宿主页面；读取插件 manifest（`manifest.yaml`）元数据与宿主适配器诊断，不读取插件私有内部状态。
- 插件包加载/安装仅使用宿主公开 PluginManager（内部 CLI/管理端点），插件自身不感知宿主内部目录/类。

### 6.2 安装、启用与生命周期

```text
validate(manifest v1 meta-schema + targets + 标准 Schema + 路径/摘要校验 + entry exports)
  → install(本地目录/npm/git 固定 tag/tgz → 内容摘要寻址的不可变插件存储；写 config/plugins.lock.yaml)
  → load(校验宿主 target/插件 lock；FunctionPluginAdapter / Cordis Component)
  → configure (setup/configSchema → nm_plugin_instance.config_json; secret → SecretStore; 记录 plugin_version/artifact_digest)
  → authorize (api_key/oauth2/device_code; pendingAuth TTL/一次性；READY)
  → enable / disable / uninstall (disposer 调用 deactivate；卸载清理注册项)
```

- **多实例/多节点一致性**：`config/plugins.lock.yaml` 记录 `schemaVersion` 与 `plugins: { <id>: { version, digest, targets, source } }`；每个节点启动/加载时比对本机已安装插件，缺失/版本或摘要不一致时在诊断中报告；Console 插件中心聚合展示各节点状态；Runtime 对快照中已被供应商/工具/中间件引用的 `gateway` 插件要求已安装且 READY，否则对应能力标记不可用并给 `PLUGIN_MISSING`/`PLUGIN_VERSION_MISMATCH` 诊断，不静默降级。**多副本 Install 规则**：以部署制品的插件目录 + 同一份 `config/plugins.lock.yaml` 为准（共享只读插件存储或流水线分发到所有节点）；管理 API 的安装/升级只在单节点或运维窗口执行并产出待分发 lock，测试/生产以所有 Console/Gateway 节点一致校验通过为准；不允许各副本运行时各写各的 lock/插件版本。`apps/gateway` 不承载 Console 页面，但需要同一套 gateway 插件。
- 插件代码不热替换：修改代码/升级需重新加载插件适配器或重启进程；配置/授权变更由宿主重建/刷新适配器状态与注册项。插件制品一旦安装不可变（摘要寻址），升级走新版本+重新 plan/加载。
- 启用/停用/卸载与配置/授权变更写框架审计；安装校验失败拒绝加载并给出明确诊断；不跳过鉴权/限流/计费/审计。
- 官方插件与第三方插件使用完全相同的 `manifest.yaml`/函数契约/宿主包装机制，无特权；来源（官方/第三方）仅作标签与签名信任策略区分；生产安装启用签名/lock 校验。

## 7. 页面/插槽扩展（v2 规划，不在 v1 契约内）

- **v1 manifest 不接受 `ui` 字段**（v1 meta-schema 未声明，出现即校验失败）；v1 的插件能力验收只覆盖后端四类能力与插件中心内置页面。
- v2 再规划可选 `ui` 声明（静态入口/组件资源路径、页面元数据、访问资源码）；页面不是独立插件类型，也不要求插件依赖 Pactor/Nexmux 前端包；届时需定义静态资源托管、页面/插槽注册与权限校验、版本化、错误边界与前端模块装配，并复用宿主固定资源码（不动态追加资源码）。
- 需要复杂前端交互的官方能力作为平台扩展（`nm-console`）的一部分实现，而不是复杂化 v1 插件契约；插件优先提供后端能力。

## 8. 示例

### 8.1 示例：默认供应商插件（一个插件多供应商，函数式）

```text
plugins/providers/default-providers/
├── manifest.yaml                       # 聚合 providers.adapters / providers.templates 声明
├── index.js                          # 仅 re-export 函数（特殊厂商才导出函数）
├── providers/
│   ├── openai.yaml                   # 纯数据模板（code/openai、adapterId/openai-chat、baseUrl、defaultModels...）
│   ├── anthropic.yaml  google-gemini.yaml  deepseek.yaml  qwen.yaml ...
│   └── index.js                      # 聚合模板数组（仅数据）
├── adapters/                         # 仅特殊厂商需要导出的函数（re-export）
└── schemas/                          # 可选标准 Schema（YAML；默认配置/扩展配置）
```

- 常见厂商复用宿主内置协议适配器（`openai-chat`/`openai-responses`/`anthropic-messages`/`gemini`/`openai-compatible` 等），多数情况下 `adapters` 为空、只提供模板数据；特殊供应商提供 `adapters` 函数即可。
- 初始状态：系统安装后没有任何供应商记录；启用 `default-providers` 后模板库出现（一个插件含多个供应商）；用户选择模板 → 填凭证/授权 → 创建供应商后才写入 `nm_provider` 等表；默认部署可通过期望加载清单默认安装该插件，但可停用/卸载/升级。

### 8.2 示例：工具/提示词/MCP 插件拆分（均在 `plugins/tools/`）

```text
plugins/tools/
├── web-search/                       # 独立插件包：Web 搜索工具
│   ├── manifest.yaml
│   ├── index.js                      # 导出 search(input, ctx)
│   ├── schemas/web-search.input.yaml / .output.yaml / config.yaml
│   └── test/
├── privacy-search/                   # 独立插件包：隐私搜索（v1 无页面；v2 才规划可选页面）
├── mcp-connector/                    # 独立插件包：通用 MCP 接入（动态工具/提示词）
│   ├── manifest.yaml                   # setup(mcpServers)、auth、capabilities.tools(dynamic)、promptSkills(dynamic)
│   ├── index.js                      # 导出 activate/deactivate/listMcpTools/invokeMcpTool/listMcpPrompts
│   └── src/mcp/client.js             # 内部实现按文件拆分（stdio / HTTP+SSE / Streamable HTTP）
└── prompt-skills/                    # 示例：按主题组织的提示词技能包
    ├── manifest.yaml                   # 声明 skills 与 template/variables 文件
    └── prompts/
        ├── code-review.md
        ├── summarize.md
        └── support-reply.md
```

- 删除/停用 `plugins/` 下全部插件后，`/api/d/tools` 为空，但核心管理面、配置、路由与基础 `/v1/**` 模型调用正常；插件增删/替换不改核心包。
- 不相关能力分插件包（搜索、MCP 接入、提示词主题包等）；不按单条提示词/单个外部服务机械拆包。

## 9. 阶段落地与验收

按 MVP 最小契约优先推进（与 01 第二~五阶段对齐；插件 UI/页面/插槽为 v2，不计入 v1 验收）：

| 阶段 | 内容 | 验收 |
| --- | --- | --- |
| 第一阶段（当前） | 现有 `nexmux.console` 平台扩展 + Pactor 页面；`plugins/` 目录与函数插件宿主后续建设 | 现有扩展 validate/pack/install/plan/apply 与页面/契约测试通过 |
| 第二阶段（v1 契约基础） | `manifest.yaml` v1 meta-schema（`plugin-manifest.v1.schema.yaml`）+ `PluginLoader` 严格校验（targets/路径/摘要/纯数据插件无 entry 规则）；`PluginManager` 安装与 `config/plugins.lock.yaml`；`nm_plugin_instance`（含 `plugin_version`/`artifact_digest`）与 SecretStore；`nm-core` 插件契约/标准 Schema 校验；纯数据插件（`default-providers` 多供应商模板、Prompt 技能数据）；`FunctionPluginAdapter` + 内部 registry 骨架 | meta-schema 正/负例测试（未知字段、缺 targets、非法路径、缺 entry）；纯 JS + `manifest.yaml` 示例可加载/卸载；默认供应商模板从 Console 可见；插件包不依赖 Cordis/Comlino/Nexmux；多节点 lock 漂移诊断测试 |
| 第三阶段（工具与动态能力） | 工具类插件（`web-search`/`privacy-search`/`tools`）、动态 MCP（`mcp-connector` 的 `listHandler`/`invokeHandler`）、`prompt-skills` 模板渲染；`/api/d/tools*` 与宿主固定资源码（`nexmux.console.tool:view`/`invoke`）；工具调用 Schema/超时/取消/配额/审计；`setup`/`configSchema` 配置与 API Key 授权 | 工具插件安装→配置→READY→从 `/api/d/tools` 可见并调用；MCP 动态工具/提示词映射到 registry；停用插件后能力注销且核心仍可运行 |
| 第四阶段（全能力与授权生命周期） | 供应商适配器/订阅插件（含 OAuth2/设备码，`pendingAuth` 共享 DB 状态）、监控插件（`onUsage`/`collect`/`healthCheck`/`evaluateAlerts`）、中间件插件；插件中心配置/授权/诊断/启停/升级；`plugin-lock` 全链路校验、生产签名/信任策略（可选） | 四类后端能力各经示例验收；OAuth 多实例回调/CSRF/PKCE/过期/单次消费通过；hook 超时/熔断/错误隔离；插件失败不影响核心链路；清空 `plugins/` 核心仍可启动/配置/基础调用 |
| 第五阶段（v2 规划，可选） | 插件 UI/页面/插槽扩展（`ui` 字段、静态资源托管、页面/插槽权限与版本化）；复杂官方能力优先仍作为 `nm-console` 平台扩展实现 | 待 v2 设计评审后单独立项 |
