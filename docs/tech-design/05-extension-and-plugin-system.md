# 05 扩展体系与网关插件能力体系设计

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（目标生产架构；当前第一阶段仅落 Comlino Extension / Cordis Component / Pactor Module，插件 SDK 与扩展注册中心为后续阶段） |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [模块与包结构](./03-module-and-package-structure.md) · [接口设计](./04-api-and-interface-design.md) · [模型调用](./09-model-invocation-design.md) · [监控体系](./06-monitoring-design.md) · [开发规范](./12-development-standards.md) |

## 1. 目标

1. 在 Comlino Extension / Cordis / Pactor 现有扩展体系上，定义一套**网关应用插件能力体系**：一个插件既可以扩展**后端功能能力**（供应商适配、工具/提示词技能、监控采集、中间件、路由策略、计费、通知等），也可以扩展**页面展示能力**（独立页面、插槽组件/页签/卡片/看板面板）。
2. 通过 `@nexmux/plugin-sdk`（运行时 + 构建/CLI 封装）把 Comlino 四件套配置、Cordis 组件注册、Pactor 模块/页面贡献、资源码、校验等低层细节包起来，让插件作者以**代码声明 + Zod 配置**的方式简单扩展。
3. 支持通过 **NPM 包**和 **代码仓库（Git URL/本地 tgz）** 安装插件；沿用 Comlino 扩展不可变制品 + lock 的安全交付模型。
4. 插件失败不能拖垮网关核心：后端 hook/工具超时、异常隔离、熔断/禁用；页面扩展错误边界隔离，不阻断核心页面。

## 2. 两层扩展模型与总体结构

| 层 | 形态 | 解决的问题 | 生命周期 |
| --- | --- | --- | --- |
| **扩展（Extension）** | Comlino Extension 制品（`extension.yaml` + 后端组件 + 可选 Pactor 前端模块 + 资源 + 配置 schema） | 交付、安装、签名/lock、依赖、版本、dev/prod 装配 | `validate → pack → install → plan → apply → [migrate] → restart`（不可热装） |
| **插件（Plugin）** | 扩展内通过 `@nexmux/plugin-sdk` 声明的能力集合，在运行时注册到 `nm-core` 契约 registry | 业务/功能扩展点：ProviderAdapter、Tool/PromptSkill、Middleware、Observer/Monitor、RoutingStrategy、PricingRule、Notifier；以及 Page/Slot 页面贡献 | 随扩展加载/卸载；注册返回清理函数 |

```text
nexmux-plugin-xxx（npm 包 / git 仓库）
  ├─ nexmux.plugin.ts / src/server/...        # SDK defineNexmuxPlugin（代码定义）
  ├─ src/client/...                          # 页面/组件（可选）
  ├─ src/pages/...                           # Pactor 页面 DSL（可选）
  └─ 生成/构建产物：
       ├─ extension.yaml                     # Comlino 扩展清单（兼容/入口/配置 schema）
       ├─ pactor.module.json                 # Pactor 模块（若含页面/组件）
       ├─ resource-catalog.yaml              # 插件资源码（view/invoke/manage）
       ├─ dist/server/{contributions,component}.js
       └─ dist-module/ + *.tgz（扩展包）
                 │
                 ▼  安装（npm / git / tgz）+ 校验
     Comlino Extension Store + config/extensions.*.yaml + lock
                 │ restart
                 ▼
   ┌──────────── nm-runtime（Gateway） ─────────────┐      ┌────────── nm-console（Admin） ──────────┐
   │ PluginRegistry（工具/供应商/中间件/监控/策略/计费）│      │ PageRegistry / SlotRegistry / Tools API  │
   │ 执行管线 hook、Tool 执行、Observer/Monitor 采集   │      │ 动态 sitemap/pages + 前端模块 + 资源码    │
   └────────────────────────────────────────────────┘      └──────────────────────────────────────────┘
                 │                                                     │
                 └────────────── Pactor 前端模块 / 插槽组件渲染 ─────────┘
```

### 2.1 扩展与插件边界

- **Comlino Extension 负责交付**：四文件一致性（`extension.yaml` / `package.json` / `pactor.module.json` / `resource-catalog.yaml`）、制品打包与安装、依赖/兼容、配置 schema、前后端入口。插件是扩展内部声明的能力，不绕过扩展单独安装。
- **Cordis Component 负责装配**：`contributions.ts` 纯声明（资源/消息/i18n/迁移元数据）；`component.ts` 在 `apply(ctx)` 中读取插件配置、注册能力、返回清理函数；`inject/provides` 声明依赖。
- **SDK 负责编码体验**：插件作者只写 `defineNexmuxPlugin({...})`（及可选页面组件），SDK/CLI 生成四文件与入口，封装 registry 注册、Zod 校验、资源码生成、Pactor 页面/组件导出、测试辅助。

## 3. 网关插件能力总览

插件可同时声明多类能力；每类能力独立注册/校验/清理。

### 3.1 纯后端能力（功能扩展）

| 能力 kind | SDK 定义 | 注册目标 | 用途示例 | 执行约束 |
| --- | --- | --- | --- | --- |
| `provider.adapter` | `defineProviderAdapter` | `plugins.providerAdapters` | 新供应商协议适配/签名/模型目录拉取/测试连接/凭证刷新 | 超时/取消（AbortSignal）；不返回/记录明文密钥；失败保留旧模型目录 |
| `tool` | `defineTool` | `plugins.tools` | 供应商隐私搜索、联网检索、图片处理、任意可调用工具；支持同步/异步/流式结果 | 输入/输出 Zod schema 校验；超时（默认 30s，可配置）；权限资源 `invoke`；限流/配额；异常隔离 |
| `promptSkill` | `definePromptSkill` | `plugins.promptSkills` | 提示词技能/系统提示模板（可绑定工具、变量、适用模型/场景），用于运行时增强或控制台选择 | 模板版本化；变量白名单/长度限制；不存密钥；可作为 Tool 的展示/调用形式 |
| `middleware` | `defineMiddleware` | `plugins.middleware` | 请求改写/参数覆盖、脱敏、工具调用增强、审计/内容过滤 | 分阶段（onRequest/onUpstreamRequest/onStreamEvent/onResponse）；阶段超时；fail-open/显式 reject；连续失败熔断禁用 |
| `monitor` | `defineMonitor` | `plugins.monitors` / `plugins.observers` | 监控扩展：指标采集、Observer 导出、实时看板数据源补充、告警评估、健康检查 | Observer 异步有界队列；指标标签基数受限；不阻塞请求；采集超时丢弃并计数 |
| `routing.strategy` | `defineRoutingStrategy` | `plugins.routingStrategies` | 自定义候选排序/过滤策略 | `<plugin>/<name>` 命名；预算 200ms；纯函数优先；异常/超时回退内置策略 |
| `pricing.rule` | `definePricingRule` | `plugins.pricingRules` | 特殊计费（按图片/按工具调用/折扣/时段） | 预算 100ms；确定、幂等；结果写入定价快照；失败回退/标 unpriced |
| `notifier` | `defineNotifier` | `plugins.notifiers` | 告警/事件通知（Webhook/IM/邮件） | 异步、超时、有限重试、脱敏；不阻塞告警主链路 |

> Prompt 技能与监控扩展按用户要求归入**纯后端工具层面**：Prompt 技能可作为 `promptSkill`（也可通过 `tool` 定义对外调用形式）；监控扩展通过 `monitor` 注册观察者/采集器/指标，持久化遵循 [06](./06-monitoring-design.md)/[08](./08-data-collection-and-aggregation.md) 的统一事件与表（不新建孤立监控表）。

### 3.2 页面展示能力（UI 扩展）

| 能力 kind | SDK 定义 | 展示位置/路由 | 说明 |
| --- | --- | --- | --- |
| `page` | `definePage` | 独立页面：路由 `/console/...`、菜单分组/排序、隐藏路由、`activeMenu` | 页面可以是 Pactor 页面 DSL（YAML）或 React 页面组件（SDK 包装为 Pactor 页面/组件）；页面声明 `access.resource` |
| `slot` | `defineSlot` | 宿主预定义插槽（见 4.2） | 向已有页面插入 Tab/卡片/操作按钮/看板面板；传上下文 props（如 provider/route/gateway 对象） |
| `toolPage` | `defineToolPage` | 工具详情/运行页（可与 `tool` 关联） | 如「供应商隐私搜索」工具页：输入表单 + 结果展示 + 配置；通过 `toolId` 绑定后端工具 |
| `settingSection` | `defineSettingSection` | 控制台设置页/插件配置页 | 插件配置表单（自动由 Zod schema 生成或自定义组件） |

- **页面与工具绑定**：插件可导出 `tool`（后端）+ `toolPage`/`slot`（前端），SDK 用 `toolId` 关联；Console 的「工具/插件」区域展示该工具页面，或通过插槽嵌入供应商详情/网关页面。
- **示例场景**：供应商隐私搜索扩展：
  - 后端：`defineTool({ name: 'privacy.search', ... })` 调用外部隐私搜索服务（或处理本地敏感查询脱敏后检索），输出结构化结果/流式结果；可选 `monitor` 采集调用次数/延迟/错误。
  - 前端：`defineToolPage({ toolId: 'privacy.search', route: '/providers/:code/privacy-search', ... })` 或 `defineSlot({ slot: 'provider.detail.tabs', component: PrivacySearchPanel })` 在供应商详情展示「隐私搜索」页签/卡片，支持输入查询、查看结果、配置该供应商的搜索工具参数。
  - 权限：自动生成 `nexmux.plugin.privacy-search:view` / `:invoke` 资源码；页面与工具调用分别校验。

## 4. 页面扩展机制（Pactor 集成）

### 4.1 页面贡献（Page Contribution）

```ts
interface PageContribution {
  id: string                         // 插件内唯一；对外 pageId: <extensionId>:<id> 或 nexmux.plugin.<plugin>:<id>
  route: string                      // 相对 basePath，如 /providers/:code/privacy-search
  title: string
  description?: string
  icon?: string
  hidden?: boolean
  activeMenu?: string
  menu?: { parent?: string; order?: number; group?: string }  // 菜单挂载位置（如 model.providers / observability）
  access: { type: 'public' | 'resource'; resource?: string } // 默认 resource，资源码自动注册
  schema: { kind: 'yaml'; yaml: string } | { kind: 'component'; component: string; props?: Record<string, unknown> }
  order?: number
}
```

- **页面 DSL**：`kind: 'yaml'` 时沿用 Pactor `*.page.yaml` 结构（首块 PageHeader、Form/Field、access 等规范）；页面 YAML 由插件包提供，经 Comlino `web.resourceRoot` / 扩展前端模块加载，不发布到静态目录。
- **组件页面**：`kind: 'component'` 时由插件前端模块导出 React 组件；SDK 生成包装 DSL/组件注册（复用 Pactor `ComponentRegistry` 与 `moduleExtensions` 机制），支持 `definePage.Component()`。
- **动态注册**：插件服务端 `contributions`/组件向 `PageRegistry` 注册页面元数据；Console 壳的 sitemap/menu 构建器（`/api/sitemap`）合并内置页面 + 已启用插件的页面贡献（菜单项、顺序、资源裁剪），`/api/pages/<pageId>` 同时服务 DSL 页面；页面鉴权仍由框架四层机制执行。
- **菜单归属**：插件页面可挂在既有菜单（供应商/路由/网关/观测/系统/设置等）下，或声明自己的分组；隐藏页面用 `hidden + activeMenu`；同一 `id` 冲突时拒绝加载并记录诊断（不覆盖内置页）。

### 4.2 插槽（Slot）与组件贡献

宿主提供稳定的插槽命名（按页面/上下文），插件通过 `defineSlot` 插入组件，不修改核心页面 YAML：

| 插槽名 | 宿主位置 | 上下文 props（示例） | 典型用途 |
| --- | --- | --- | --- |
| `provider.list.actions` | 供应商列表页头/卡片操作区 | `{ provider? }` / 列表级 props | 插件工具入口按钮 |
| `provider.detail.tabs` | 供应商详情 Tab 区 | `{ provider }`（详情 VO 摘要） | 隐私搜索面板/供应商扩展配置 |
| `provider.detail.sections` | 供应商详情基础区块下方 | `{ provider }` | 供应商专属状态/工具组件 |
| `route.detail.sections` | 路由详情页 | `{ route }` | 路由策略辅助分析/自定义策略展示 |
| `gateway.detail.tabs` | 网关详情页 | `{ gateway }` | 网关扩展工具/监控面板 |
| `gateway.list.actions` | 网关列表操作区 | `{ gateway }` | 对接入方式的扩展 |
| `monitor.route.widgets` | 路由监控页（实时看板/路由状态/流水附近） | `{ snapshot?, route? }` | 插件监控卡片/自定义指标 |
| `dashboard.widgets` | 监控概览页 | `{ range }` | 业务扩展指标卡/分析面板 |
| `settings.sections` | 服务设置页 | `{ settings }` | 插件配置区块 |
| `plugin.tool.page`(由 toolPage 使用) | 工具页面路由 | `{ toolId, config }` | 工具运行/配置 |

```ts
interface SlotContribution {
  id: string
  slot: SlotName
  title?: string
  component: string                   // 插件前端模块导出的组件名
  order?: number
  when?: string                       // 简单条件（如 provider.category == 'relay'），由宿主安全求值或组件自行处理
  access?: { resource?: string }      // 需要展示/操作时的资源
  props?: Record<string, unknown>     // 静态/默认 props
}
```

- **运行时插槽渲染**：宿主页面注册 `SlotOutlet`（Pactor 组件/React 组件）：按 slot 名称查询已启用插件贡献 → 渲染插件组件（错误边界隔离、未知组件降级空态）；上下文 props 由宿主从当前页面数据注入；组件通过插件 API/标准 `/api/d/**` 或 `/v1/**` 获取数据。
- **前端模块装配**：插件前端入口导出 `extensions = { components, actions, messages }`（与当前 `nm-console` 一致），由 Pactor 模块构建/装载合并到宿主 ComponentRegistry；SDK 自动从 `defineNexmuxPlugin` 的页面/插槽组件生成该导出。
- **样式/主题**：插件组件使用 SDK 提供的样式基础与主题 CSS 变量，不覆盖宿主全局样式；样式随插件 `dist-module` 注入并作用域化（命名前缀/SDK class 约定）。
- **安全**：插槽组件受错误边界保护；`access.resource` 校验由服务端页面/数据接口保证，前端隐藏不等于授权；插件页面/插槽组件不能读取其他插件私有状态/密钥。

## 5. 插件 SDK 封装设计（`@nexmux/plugin-sdk`）

### 5.1 定位

- 以 **代码定义**（`nexmux.plugin.ts` / `defineNexmuxPlugin`）+ **当前 Comlino Extension / Cordis / Pactor 体系** 做一层薄封装：
  - 输入：插件元信息、能力列表（provider/tool/promptSkill/middleware/monitor/strategy/pricing/notifier）、页面/插槽贡献、资源码、Zod 配置 schema；
  - 输出/动作：运行时注册到 registry（带自动清理）；构建时由 CLI 生成 `extension.yaml` / `pactor.module.json` / `resource-catalog.yaml` / contributions/component/前端入口；测试工具；安装/打包命令。
- 不隐藏底层：仍生成/遵守 Comlino 四文件与制品规范；高级场景可 `rawExtensions` 或自定义 hooks 访问底层 Cordis/Comlino 能力（受规范约束）。

### 5.2 定义接口（概念）

```ts
import { defineNexmuxPlugin, defineTool, defineSlot, defineProviderAdapter, z } from '@nexmux/plugin-sdk'

export default defineNexmuxPlugin({
  id: 'privacy-search',                 // -> npm package @scope/nexmux-plugin-privacy-search / extension id nexmux.plugin.privacy-search
  name: { 'zh-CN': '供应商隐私搜索', 'en-US': 'Provider Privacy Search' },
  version: '1.0.0',
  targets: ['admin', 'gateway'],
  compatibility: { nexmux: '>=1.0.0 <2.0.0', comlino: '^0.5.0', pactor: '^1.80.0' },
  config: z.object({
    endpoint: z.string().url().optional(),
    apiKeyRef: z.string().optional(),   // secret 引用（env/KMS），不存明文配置
    defaultLang: z.string().default('zh-CN')
  }),
  backend: {
    tools: [
      defineTool({
        id: 'privacy.search',
        title: '隐私搜索',
        description: '对敏感查询做本地脱敏后检索并返回聚合结果',
        input: z.object({ query: z.string().min(1).max(2000), providerCode: z.string().optional() }),
        output: z.object({ results: z.array(z.object({ title: z.string(), url: z.string(), snippet: z.string() })) }),
        timeoutMs: 15000,
        async execute({ input, config, signal, logger, metrics, tools }) {
          // 可调用其他工具/提示词技能/监控；signal 支持取消；不记录查询敏感内容到日志
          metrics.counter('queries_total').inc()
          return { results: await searchWithConfig(input, config, signal) }
        }
      })
    ],
    promptSkills: [/* definePromptSkill(...) */],
    monitors: [/* defineMonitor({ id:'privacy-search.metrics', observers:[...], metrics:[...] }) */],
    middleware: [/* defineMiddleware({ name:'privacy-guard', hooks:{ onRequest(...) {} } }) */],
    providerAdapters: [/* defineProviderAdapter(...) */]
  },
  pages: [
    defineSlot({
      id: 'privacy-search-panel',
      slot: 'provider.detail.tabs',
      title: '隐私搜索',
      component: './client/PrivacySearchPanel',
      order: 90,
      access: { resource: 'nexmux.plugin.privacy-search:view' }
    }),
    defineToolPage({
      id: 'privacy-search-page',
      toolId: 'privacy.search',
      route: '/tools/privacy-search',
      title: '隐私搜索',
      component: './client/PrivacySearchPage'
    })
  ]
})
```

- `defineTool` / `definePromptSkill` / `defineMonitor` / `defineMiddleware` / `defineProviderAdapter` / `defineSlot` / `definePage` / `defineToolPage` 等为**声明式定义函数**：校验字段、推导类型、生成资源码默认值（`view`/`invoke`/`manage`）与默认权限。
- SDK 自动生成资源码：`nexmux.plugin.<id>:view`（访问页面/查看）、`:invoke`（工具/技能调用）、`:manage`（插件配置）；同时写入插件 `resource-catalog.yaml` 并注册到框架资源目录（需遵守资源码命名规范；插件 id 做 kebab-case 规范化）。
- SDK 自动生成配置 schema：Zod → JSON Schema `extension.yaml.configuration`，并校验 secret 引用（`*Ref`/`secret()` 类型只允许引用 env/secret 名，不写明文）。
- 运行注入上下文（`execute`/hook/observer 的参数）：`input`（Zod 校验后）、`config`（插件启动配置校验后）、`ctx`（请求/页面上下文、工具调用器、logger、metrics、tracer、signal、secrets resolver 元数据）。SDK 负责把 Comlino/Cordis 注入（`inject`）包装到用户函数，避免作者直接操作框架底层。
- 测试辅助：`@nexmux/plugin-sdk/testing` 提供 `createPluginTestContext()`（内存注册表/配置、Zod 校验、mock 工具/请求上下文），插件可以对定义/能力注册/清理/页面元数据生成进行单测。

### 5.3 构建与生成产物

CLI（建议包名 `@nexmux/plugin-cli`，可通过 `npx @nexmux/plugin-cli` 或 `pnpm exec nexmux-plugin` 调用）：

```bash
nexmux-plugin init privacy-search          # 生成插件工程骨架（server/client/pages/manifest/tsconfig/tests）
nexmux-plugin build                        # 编译服务端/前端，生成 extension.yaml/pactor.module.json/resource-catalog.yaml 与 dist/dist-module
nexmux-plugin validate                     # 校验四文件/契约/资源码/页面插槽/schema
nexmux-plugin pack                         # 生成 Comlino 扩展 tgz（可签名）及 manifest 摘要
nexmux-plugin add <npm|git|tgz|dir>        # 安装（见第 6 节）
nexmux-plugin remove <id>                  # 按扩展生命周期卸载/停用并更新 lock
```

生成目录（示例）：

```text
privacy-search-plugin/
├── package.json                 # name: @scope/nexmux-plugin-privacy-search; peerDependencies: @nexmux/plugin-sdk
├── nexmux.plugin.ts             # SDK 定义入口（build 时加载）
├── src/
│   ├── server/tool.ts           # defineTool/execute 实现
│   └── client/
│       ├── PrivacySearchPanel.tsx
│       └── PrivacySearchPage.tsx
├── test/plugin.test.ts
└── 构建生成：extension.yaml / pactor.module.json / resource-catalog.yaml / dist/ / dist-module/
```

## 6. 安装与交付方式（NPM / 代码仓库）

### 6.1 制品与来源

| 来源 | 命令示例 | 说明 |
| --- | --- | --- |
| NPM 包 | `nexmux-plugin add @scope/nexmux-plugin-privacy-search@1.2.0` 或 `pnpm nx-plugin add ...` | 解析 npm registry tarball（已构建含 `dist/` 与 `extension.yaml`）；校验 package 的 `nexmuxPlugin` 元信息/兼容性/integrity（`integrity`/`dist.integrity` 或 lock digest） |
| Git 仓库 | `nexmux-plugin add github:org/nexmux-plugin-privacy-search#v1.2.0` / `https://git.../repo.git#<commit>` | 建议固定 tag/commit；CLI 浅克隆 → 安装依赖 → `nexmux-plugin build` → pack → 走扩展安装生命周期；私有仓库用 git 凭据/环境变量 |
| 本地制品/开发 | `nexmux-plugin add ./dist/nexmux.plugin-privacy-search-1.2.0.tgz` / `--link ./privacy-search-plugin` | 本地开发/离线；link 仅开发环境（生产禁用或显式 `--dev`） |
| 私有 Registry | 配置 `.npmrc`/私有 npm 镜像 | 与企业制品库/Nexus/Artifactory 一致；lock 记录源与完整性 |

### 6.2 安装流程（沿用 Comlino 扩展生命周期）

```text
nexmux-plugin add <source>
  → 解析来源（npm pack / git clone+build / tgz）
  → 读取并校验 extension.yaml（id/version/compat/targets/依赖/配置 schema）
  → 校验签名/摘要（生产要求签名或 lock 校验；allowUnsigned 仅非生产）
  → 扩展安装：validate → pack（若源码）→ install(artifact store) → plan → apply（写 config/extensions.*.yaml + lock）
  → 如插件携带数据库迁移：提示/执行 migrate（默认需显式确认或 --migrate；生产独立执行）
  → 重启/生效（当前不支持在线热装）：重启 Console 与/或 Gateway 进程
```

- Lock 记录：扩展 id、version、来源类型（npm/git/tgz）、source URL/包名、resolved（tag/commit/digest/integrity）、targets、依赖、签名信息；升级/回滚通过版本固定与 lock 重放。
- 安装 CLI 是对 Comlino 扩展生命周期与 `scripts/install-extension.mjs` 的封装；不绕过框架的 plan/apply/制品存储。`extension.yaml.configuration` 的默认值/实例配置写 `config/extensions.*.yaml` 的 `config` 块（secret 只存引用）。
- 权限最小化：`nexmux-plugin add` 需要管理员权限；生产环境开启签名/lock 校验（`verifyLock`/`allowUnsigned=false`），插件代码为**受信进程内代码**（非沙箱）；发布到 npm 的插件建议 provenance/签名。

### 6.3 插件配置管理

- 插件配置 schema（Zod/JSON Schema）用于生成安装/管理页表单与启动校验；修改配置走配置写入 + 扩展重新加载（restart 生效），写框架审计（不新建审计表）。
- 插件启停/升级通过扩展生命周期（不可在线热装）；SDK 提供 `nexmux-plugin config`/管理页只读/编辑包装（写入 desired state，需重启生效）。

## 7. 插件执行、生命周期与诊断

### 7.1 后端执行约束

- **工具调用**：`ToolRegistry.invoke(toolId, input, ctx)`：SDK/Zod 校验输入 → 权限/资源检查（`invoke`）→ 超时（默认 30s，可配置上限）→ 执行（支持 `AbortSignal`）→ 输出 schema 校验 → 指标/日志（脱敏）/框架审计（可选）→ 返回；错误映射为统一错误码；同一工具并发/限流可继承全局策略。
- **Prompt 技能**：版本化模板 + 变量校验；可绑定工具调用；在控制台或运行时按资源/场景启用；不直接持有密钥。
- **Monitor/Observer**：`monitors` 可实现 `Observer`/`Collector`/指标注册/告警评估扩展；经统一有界队列/指标 Registry 运行，标签需通过基数白名单校验；不阻塞请求；丢弃计数。
- **Middleware/Strategy/Pricing/Notifier**：遵守 [插件契约与 Hook 阶段](#8-运行时契约摘要)（原有 05 文档契约继续有效：ProviderAdapter/RoutingStrategy/GatewayMiddleware/PricingRule/Observer/Notifier）。
- **安全**：所有插件能力运行在受信进程内，但不得绕过鉴权/限流/计费/审计；不读取未授权正文/凭据；SDK 不向插件函数暴露明文密钥（仅 `secrets` 引用解析/受控句柄按需）；插件配置/调用审计通过框架 Audit。

### 7.2 前端插件约束

- 组件运行在宿主 React/Pactor 组件树内（错误边界 + Suspense 降级）；不允许 `eval`/动态远程脚本/任意 iframe HTML；前端只通过标准 API SDK（`@nexmux/plugin-sdk/client`）访问数据，不直接操作宿主内部 store/其他插件状态。
- 插槽/页面贡献必须有唯一 id、合法插槽名、可解析组件；构建时 `nexmux-plugin validate` 拦截缺失组件/无效资源。
- 样式作用域化（前缀/Shadow DOM 可选，首版 CSS 作用域约定）+ 主题变量；响应式与暗色主题测试。

### 7.3 诊断与可观测

- 插件诊断数据：扩展 lock/状态、注册表摘要（tools/adapters/middleware 顺序/pages/slots）、hook 调用次数/超时/失败/拒绝/熔断状态、工具调用指标（`nexmux_plugin_<id>_*` 指标命名空间，标签遵循基数约束）、最近错误（脱敏）。
- 插件中心（可选页面/CLI `nexmux-plugin list/inspect`）只读展示上述信息；启停/升级通过扩展生命周期流程。
- 与监控/日志集成：插件执行指标进 prom-client Registry；日志用注入的 Pino child logger（带 `pluginId`/`toolId`）；Trace span 关联 requestId/traceId。

## 8. 运行时契约摘要（原插件契约保留）

以下契约定义在 `nm-core/src/plugin`，`nm-runtime`/Console 与 SDK 实现 registry：

- `ProviderAdapter`：`id/displayName/protocols`，`listModels?/testConnection?/prepareRequest?/refreshCredential?`；无状态/自管理缓存，支持 `AbortSignal`；同步失败保留旧目录；不暴露密钥。
- `GatewayMiddleware`：`name/priority`，`onRequest / onUpstreamRequest / onStreamEvent / onResponse`；阶段超时与 fail-open/reject 语义；流式事件逐条处理不得等待慢 IO。
- `Observer` / `Monitor`：`onUsage(row: UsageRow)` 异步 fire-and-forget；有界队列；丢弃计数；不可修改响应/计费。
- `PricingRule`：`resolvePrice(input) → PricingResult`（单价/倍率/特殊计费）；预算 100ms；结果固化进定价快照；失败回退/未定价。
- `RoutingStrategy`：`order(input) → CandidateRef[]`；`<plugin>/<name>` 命名；超时 200ms 回退内置策略；结果写入决策轨迹。
- `Notifier`：`notify(event)` 异步、超时、重试上限、脱敏。
- `ToolRegistry` / `PromptSkillRegistry` / `PageRegistry` / `SlotRegistry`：见上文；`NexmuxPluginRegistry` 作为统一访问入口（`ctx.get('nexmux.plugins')`）。

## 9. 阶段落地与验收

| 阶段 | 内容 | 验收 |
| --- | --- | --- |
| 第一阶段（当前） | 现有 `nexmux.console` 扩展 + Pactor 页面；插件 SDK/registry 尚未实现 | 现有四文件一致与 validate/pack/install/plan/apply 通过；页面/契约测试绿色 |
| 第二阶段 | `nm-core` 插件契约与 Tool/PromptSkill/ProviderAdapter registry 定义；`nm-runtime` 内置 adapter/strategy 走 registry；`nm-console` PageRegistry/SlotRegistry 基础 | 内置能力经 registry 工作；生命周期清理测试；页面/插槽注册与权限/资源校验测试 |
| 第三阶段 | `@nexmux/plugin-sdk` 运行时 + 构建 CLI 初版（defineNexmuxPlugin/defineTool/defineSlot/definePage；生成四文件/资源/配置 schema）；示例隐私搜索插件（后端 tool + 供应商详情页签/工具页）；安装 npm/git/tgz 流程 | 示例插件经 `nexmux-plugin add` 安装生效；工具调用与页面展示可用；权限/超时/错误边界/卸载测试通过 |
| 第四阶段 | 全量插件类型（promptSkill/monitor/middleware/strategy/pricing/notifier）、插件配置注入补齐（desired-state config → 组件）、插件诊断/管理页、测试 SDK、插件市场/目录（可选） | 各类示例插件通过扩展生命周期安装；hook 超时/熔断/诊断；插件失败不影响核心链路 |
| 第五阶段 | 签名/lock/私有 registry、多版本兼容矩阵、性能与安全审计、插件运营与升级/回滚演练 | 生产签名校验/回滚演练通过；插件指标/日志/审计接入可观测体系；安全评审通过 |

## 10. 关联文档

- [整体架构](./01-overall-architecture.md) · [模块与包结构](./03-module-and-package-structure.md) · [接口与契约](./04-api-and-interface-design.md)
- [模型调用技术方案](./09-model-invocation-design.md) · [监控体系](./06-monitoring-design.md) · [日志与审计](./07-logging-and-audit.md) · [安全与权限](./10-security-and-permissions.md) · [开发规范](./12-development-standards.md)
