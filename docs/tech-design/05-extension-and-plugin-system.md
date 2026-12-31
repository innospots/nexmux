# 05 扩展体系与插件体系设计

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（目标生产架构；第一阶段仅落 Comlino Extension / Cordis Component / Pactor Module，插件 registry 为后续阶段） |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [模块与包结构](./03-module-and-package-structure.md) · [接口设计](./04-api-and-interface-design.md) · [模型调用](./09-model-invocation-design.md) · [开发规范](./12-development-standards.md) |

## 1. 两层扩展模型

Nexmux 的扩展能力分两层，边界必须分清：

| 层 | 形态 | 解决的问题 | 生命周期 | 载体 |
| --- | --- | --- | --- | --- |
| **扩展（Extension）** | Comlino Extension 制品 | 交付/安装/装配：新增业务域、端点、页面、资源、迁移、前端模块 | `validate → pack → install → plan → apply → migrate → restart`（不可在线热装） | `extension.yaml`、`package.json`、`pactor.module.json`、`resource-catalog.yaml`、`src/server/contributions.ts`、`src/server/component.ts`、`src/client/*`、`src/pages/*` |
| **插件（Plugin）** | 进程内 Cordis 服务/注册项 | 在不改核心的前提下替换/扩展运行时行为（Provider 适配、路由策略、中间件、计费规则、观测、通知） | 随扩展加载/卸载；在 `apply(ctx)` 中注册能力，返回清理函数 | 遵循 `nm-core` 契约，通过 `nexmux.plugins` / 专用 registry 注册 |

> 前端 UI 扩展属于扩展层：Pactor Module 页面/组件；首版不提供 iframe HTML 沙箱、不支持插件覆盖内置页面；目标插件可附带 Pactor 管理页，但需纳入资源码与页面鉴权。

## 2. Comlino Extension：交付与装配

### 2.1 四个配置文件

| 文件 | 负责阶段 | 关键内容 | 约束 |
| --- | --- | --- | --- |
| `extension.yaml` | manifest / install / activate | `schemaVersion`、`id`、`version`、`targets`、`compatibility`（comlino/cordis/pactor/databases）、`dependencies.extensions/optionalExtensions`、`lifecycle`、`backend.contributions`、`backend.components.admin`、`frontend.modules`、`configuration`（可选） | `id/version/targets/compatibility/lifecycle` 必填；`version` 与 `package.json` 一致；组件 key 必须在 targets 中；`frontend.modules[].id` 与 `extension.yaml.id`、`package.json.name` 对齐 |
| `package.json` | npm / 构建 / pack | 包名、版本、`exports`、构建脚本、`files`、依赖；可选 `nexmux` 展示元信息（非安全声明） | 包名与 `frontend.modules[].package` 一致；不内联框架内部源码 |
| `pactor.module.json` | Pactor module build | `id`、`basePath`、`yamlRoot`、`sitemap`、`clientEntry`、`publicDir`、`access.default`、`tailwind` | `id` 与扩展/包名一致；`basePath` 稳定；模块页面不被拷贝到静态目录 |
| `resource-catalog.yaml` | 启动期资源元数据 / IAM UI | `catalogId`、域名/模块/资源分组（view/operation）、中英文 displayName、orderIndex | 资源码全局唯一、与后端注册一致；仅声明页面/端点资源，不负责授权判定 |

### 2.2 三类后端入口边界

| 入口 | 职责 | 禁止 |
| --- | --- | --- |
| `src/server/contributions.ts`（Contribution） | 启动收集阶段纯声明：资源、消息/i18n、设置、字典、导航、前端模块、迁移元数据 | 打开数据库、启动定时器、注册 HTTP、修改部署状态、读环境副作用的业务逻辑 |
| `src/server/component.ts`（Extension Component 聚合入口） | 将各 feature component 组合到 realm；每个 feature 拥有 `src/server/<feature>/component.ts` 创建服务与端点 | 堆积领域逻辑；把业务代码写进 `apps/shell`；绕过 Cordis 依赖图 |
| `extension.yaml` | 打包元数据、targets、依赖声明、组件入口、前端模块 | 作为运行时依赖注入的唯一来源（manifest 依赖与 Cordis inject/provide 是两张图，不能互相替代） |

### 2.3 Cordis Component 规范

```ts
// 概念骨架：feature component
import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'

export const name = 'nexmux.route'
export const inject = ['api', 'nexmux.repositories'] as const
export const provide = ['nexmux.route.service'] as const

export function apply(ctx: Context): () => void {
  const api = ctx.get('api') as ApiRegistry
  const routeService = createRouteService(ctx)
  ctx.provide('nexmux.route.service', routeService)

  const disposers = [registerListRoutesEndpoint(api, routeService), registerCreateRouteEndpoint(api, routeService)]

  // 定时器/监听器/bus 订阅在这一层创建并在清理函数中释放
  return () => {
    for (const dispose of disposers) dispose?.()
    routeService.dispose?.()
  }
}
```

规则：
- `inject` 只声明真实 Cordis 服务键（如 `api`、`db`、`nexmux.repositories`、`nexmux.plugins`）；`provide` 声明发布服务键；通过 `ctx.provide(key, service)` 发布并返回/注册 disposer。
- 启动失败必须向上传播；`apply` 中创建的资源（定时器、订阅、连接、监听）必须可回滚清理；扩展卸载/关闭时释放。
- 服务层不依赖 Fastify；HTTP 端点统一通过 `ApiRegistry` 注册；每个端点文件一个路由并显式声明 `access/schema/resource`。
- 组件 `apply` 不执行数据库迁移、不激活其他扩展、不重启进程；迁移/激活由部署流程 `comlino db migrate` / `plan/apply` / restart 完成。

### 2.4 目标扩展包划分

| 扩展 ID | 包 | targets | 职责 | 阶段 |
| --- | --- | --- | --- | --- |
| `nexmux.console` | `@nexmux/nm-console` | `admin` | 控制台页面/组件/动作 + `/api/d/**` 管理端点 + 资源声明 | 当前已存在 |
| `nexmux.runtime`（目标） | `@nexmux/nm-runtime` | `standalone` / `runtime`（待框架支持，或作为 shared 组件由 gateway 壳加载） | `/v1/**` 网关管线、协议适配、策略、遥测、插件 registry | 第二阶段起 |
| `nexmux.core`（库，非扩展） | `@nexmux/nm-core` | — | 领域实体/仓储/服务/契约/迁移/插件契约 | 第二阶段起 |
| `nexmux.plugin-*`（示例/第三方） | 独立扩展包 | `admin` + `standalone` 或按需 | 只注册插件扩展点；不修改核心表结构（除非自带迁移与资源） | 第四阶段起 |

> 当前 `packages/nm-console/extension.yaml` 已声明 `targets: [admin]`、frontend module `nexmux.console`、schema `sqlite/mysql/postgresql`；新增扩展必须保持 `extension.yaml` 与 `package.json`、`pactor.module.json`、`resource-catalog.yaml` 四方一致，打包后用 `comlino extension validate/explain` 校验。

### 2.5 扩展生命周期与锁

1. `validate`：校验四文件一致性、入口存在、资源唯一、兼容范围。
2. `pack`：构建 `dist/server`、`dist-module` 与压缩包 `*.tgz`（制品不可变）。
3. `install`：写入扩展 artifact store（校验摘要/签名；生产 `verifyLock` 开启，不允许 unsigned）。
4. `plan`：计算期望状态与当前 lock 差异（无副作用）。
5. `apply`：只写 `config/extensions.admin.lock.yaml`，不迁移、不热加载、不重启。
6. `migrate`：独立执行三方言数据库迁移（若扩展携带迁移/领域表）；当前第一阶段无业务表迁移。
7. `restart`：重启进程使扩展生效（`activation: restart`，`preserveData: true`）。

- 扩展配置通过 `extension.yaml.configuration.schema/defaults` 校验，实际实例配置放 `config/extensions.*.yaml` 的 `config` 块（敏感值使用环境变量/secret 引用，不写明文）；配置注入需由 Nexmux 宿主/后续 Comlino 版本补齐（当前第一阶段 desired-state config 尚未注入组件），注入前做 Zod/Schema 校验。
- `package.json.nexmux` 元数据仅用于控制台展示（displayName、kinds、providers、icon、description），不是能力声明或安全依据；真实能力以运行时 registry 为准。

## 3. 插件体系设计（Runtime 扩展点）

### 3.1 插件种类与职责

| 插件种类 | 扩展点/接口 | 职责 | 约束与默认行为 |
| --- | --- | --- | --- |
| `provider-adapter` | `ProviderAdapterRegistry.register(type, adapter)` | 声明支持的协议/能力；凭证校验/签名；模型目录同步；连接测试；构造上游请求补丁；可选用量/凭据刷新 | 无状态或自管理缓存；必须支持 `AbortSignal` 超时/取消；同步失败保留旧目录；不暴露明文凭证 |
| `routing-strategy` | `RoutingStrategyRegistry.register(name, strategy)` | 给定请求摘要、候选池、健康/配额/价格/历史观测和 options，返回候选排序/过滤 | 内置名称预留，第三方必须 `<plugin>/<name>`；纯函数优先；预算 200ms；异常/超时回退内置策略并写决策轨迹 |
| `gateway-middleware` | `GatewayMiddlewareRegistry.register(middleware)` | 分阶段 Hook：`onRequest` / `onUpstreamRequest` / `onStreamEvent` / `onResponse` / `onUsage`（Observer） | 按 `priority` 排序；阶段超时隔离；异常默认 fail-open（原请求/原事件透传），显式 reject 除外；连续失败可熔断禁用；不得读取/修改凭据 |
| `pricing-rule` | `PricingRuleRegistry.register(rule)` | 解析单价/折扣/特殊计费单位（如按图片张数），或做后置调整 | 必须确定、快速（默认 100ms）、幂等；结果写入 `pricingSnapshot`；失败回退上一级价格或标记 `unpriced`；不阻断请求；不得修改计费结果 |
| `observer` | `ObserverRegistry.register(observer)` | 请求结束后接收 `UsageRow`（不含正文/密钥），导出指标/日志/Webhook 或写入外部系统 | 异步 fire-and-forget；有界队列；满/超时丢弃并计数 `observer_dropped_total`；绝不阻塞响应 |
| `notifier` | `NotifierRegistry.register(notifier)` | 接收告警/预算阈值事件，发送 Webhook/IM/邮件等通知 | 异步、超时、失败重试上限；脱敏；不阻塞告警主流程 |
| `console-page`（扩展层） | Pactor Module 页面/组件 | 插件自带管理/诊断页面（如数据分析、供应商专用配置） | 通过应用 sitemap 注册菜单；资源码与页面鉴权；不做 iframe 沙箱；不直接覆盖内置页面 |

**明确不做**：Agent 插件、MCP/Tool 宿主、任意 UI HTML 注入、OpenCode/Bun 兼容层、在线下载执行。

### 3.2 插件契约（定义在 `nm-core`，运行时实现于 `nm-runtime`）

```ts
// 概念接口（最终类型落在 nm-core/src/plugin 下，遵循命名/无 any/.js 导入规范）
export interface NexmuxPluginRegistry {
  readonly providerAdapters: ProviderAdapterRegistry
  readonly routingStrategies: RoutingStrategyRegistry
  readonly gatewayMiddleware: GatewayMiddlewareRegistry
  readonly pricingRules: PricingRuleRegistry
  readonly observers: ObserverRegistry
  readonly notifiers: NotifierRegistry
}

export interface ProviderAdapter {
  id: string
  displayName: string
  protocols: ProtocolId[]
  listModels?(input: { provider: ProviderRef; credential: CredentialRef; signal: AbortSignal }): Promise<UpstreamModel[]>
  testConnection?(input: { provider: ProviderRef; credential: CredentialRef; signal: AbortSignal }): Promise<ConnectionTestResult>
  prepareRequest?(input: UpstreamRequestInput): Promise<UpstreamRequestPatch | void>
  refreshCredential?(input: { provider: ProviderRef; credential: CredentialRef; signal: AbortSignal }): Promise<CredentialPatch | void>
}

export interface RoutingStrategy {
  name: string
  label: string
  order(input: RoutingStrategyInput): CandidateRef[] | Promise<CandidateRef[]>
}

export interface GatewayMiddleware {
  name: string
  priority?: number
  onRequest?(ctx: GatewayRequestContext, req: GatewayRequest): GatewayRequest | RejectResult | void | Promise<GatewayRequest | RejectResult | void>
  onUpstreamRequest?(ctx: GatewayAttemptContext, req: UpstreamRequest): UpstreamRequest | void | Promise<UpstreamRequest | void>
  onStreamEvent?(ctx: GatewayRequestContext, event: ProtocolEvent): ProtocolEvent | null | void | Promise<ProtocolEvent | null | void>
  onResponse?(ctx: GatewayRequestContext, res: GatewayResponse): GatewayResponse | void | Promise<GatewayResponse | void>
}

export interface PricingRule {
  name: string
  priority?: number
  resolvePrice(input: PricingInput): PricingResult | void | Promise<PricingResult | void>
}

export interface Observer {
  name: string
  onUsage(row: UsageRow): void | Promise<void>
}

export interface Notifier {
  name: string
  notify(event: AlertEvent): void | Promise<void>
}
```

- `UsageRow` 保存请求级摘要（requestId/traceId/time/source/client/route/requestedModel/provider/model/protocol/stream/status/error/httpStatus/latency/ttft/attempts/failover/tokens/cost/billed/priced/pricingVersion），不含 Prompt/Response 正文与密钥。
- `GatewayRequestContext` 携带只读请求元数据、children/attempts、per-request `state`（hook 间共享，不跨请求）；`credentialRef` 仅元数据（id/名称/提示），不含明文。
- 所有插件契约接口在 `nm-core` 以最小必要字段定义；`nm-runtime` 的 registry 通过 `ctx.provide('nexmux.plugins', registry)` 发布，插件组件 `inject: ['nexmux.plugins']`（或具体子 registry key）注册。

### 3.3 Gateway Hook 阶段与执行契约

| 阶段 | 输入 | 允许操作 | 超时/失败策略 |
| --- | --- | --- | --- |
| `onRequest` | 请求上下文（client、route alias、协议、模型、请求体克隆、headers、无密钥）、插件 options | 重写模型/参数/系统提示；返回 `{ reject: { status, code, message } }` 拦截请求 | 总预算默认 1s（可配置上限 3s）；超时/异常保持原请求继续；显式 reject 生效并写审计/日志 |
| `onRoute`（只读/建议） | 路由候选与策略结果 | 观察选路、附加 trace 信息（不改变候选，避免与路由配置双写） | 只读；异常忽略 |
| `onUpstreamRequest` | 每次上游尝试的 URL/headers/body 克隆、provider/model、credential 元数据 | 修改当次上游请求体/headers（协议补丁/厂商特殊参数） | 仅影响当前 attempt；异常丢弃修改并用原请求 |
| `onStreamEvent` | 协议解析后的增量事件（SSE/非流式块） | 修改事件字段、脱敏还原；返回 `null` 丢弃事件 | 事件级预算 20~50ms；超时/异常直接透传当前事件；连续失败可暂时禁用 hook（熔断） |
| `onResponse` | 非流式/聚合响应 | 修改响应（模型名回写为请求模型、内容转换） | 超时/异常使用原响应 |
| `onUsage`（Observer） | 请求完成后的 `UsageRow` | 异步导出/统计/通知；不可修改响应/计费 | 有界队列；丢弃计数；绝不阻塞响应 |

- 执行顺序：内置处理（协议转换/路由/限流）→ 插件 hook 按 priority 升序；同类插件顺序稳定（priority 相同按注册名）。
- 所有 hook 调用统计（次数/成功/失败/超时/拒绝/平均耗时）用于诊断/监控；不记录请求正文/凭据。
- **安全与一致性**：插件不得绕过鉴权、配额、计费与审计；`PricingRule` 只决定单价/规则，最终计算由核心计费引擎完成；Observer 只能读。

### 3.4 插件配置、发现与诊断

- **配置来源**：插件作为扩展的一部分通过 `extension.yaml.configuration.schema/defaults` 声明；实例配置在 `config/extensions.*.yaml` 的 `config`（按环境覆盖）；敏感配置只接受 secret 引用；启动前校验，非法配置阻止加载并记录诊断。
- **发现/展示**：插件中心（目标页面）读取扩展 lock + registry 只读信息：
  - 已安装/启用插件：名称、版本、发布者、kind、target、lock digest、状态（loaded/error/disabled）；
  - 注册明细：Provider 类型、策略名、Middleware 顺序、Observer、PricingRule、Notifier；
  - 诊断：hook 调用数/失败/超时/拒绝、熔断状态、最近错误（无敏感正文）、平均耗时；启动失败原因；
  - 操作：只读为主；启停/升级通过 Comlino 扩展生命周期 CLI/流程，不在页面直接热改运行时状态。
- **审计**：插件启用/停用/配置变更/错误通过 `audit_operation`（resource_type=PLUGIN）与运行日志记录；不会记录插件配置中的 secret 明文。
- **与框架衔接待补项**：当前 Comlino 0.5.1 的 deployment loader 尚未把 desired-state `config` 注入 Cordis 组件；需在 Nexmux 插件宿主（或后续 Comlino 版本）读取 lock/desired config，Zod 校验后注入 `nexmux.plugins` 配置服务；插件 registry 服务 key 需在 `nm-core` 定义契约、`nm-runtime` 提供实现并由 gateway 壳 `inject`。

## 4. Pactor 前端扩展规范

- **页面路由**：模块 `src/pages/sitemap.yaml` 只声明页面路由；菜单由应用级（`apps/shell` / 目标 `apps/console`）sitemap 定义，部分页面由框架自动注册（当前 `nm-console` 页面通过应用 sitemap `pageId: nexmux.console:<pageId>` 挂载）。
- **组件/动作**：客户端组件按 feature 放 `src/client/<feature>/components`；客户端 actions 仅封装浏览器侧无法用 DSL 表达的逻辑（如流式测试对话、复杂图表交互）；`src/client/index.tsx` 仅聚合 `{ components, actions, messages }`。
- **页面权限**：页面显式 `access`（`public` 或 `resource`）；受保护页面与节点/按钮按 `access.requests`/资源码裁剪；权限声明与后端端点（`resource`）分别校验，缺一不可。
- **i18n**：客户端消息放 `<feature>.messages.ts`，服务端放 `resources/i18n/<locale>.json`；DSL 字段使用已登记 `$i18n{}`；不得把未解析 `$i18n` 对象注入普通客户端 props。
- **样式**：组件样式按 feature 的 `styles.css` 或共享 `shared/styles.css`；使用主题 CSS 变量支持浅/深色，不写死颜色；新增页面/组件需通过打包校验与契约测试。

## 5. 示例插件与目录结构

```text
packages/nm-plugin-acme/
├── extension.yaml                 # id: nexmux.plugin-acme, targets: [admin, standalone(如支持)]
├── package.json                   # name: @nexmux/nm-plugin-acme, nexmux 展示元信息
├── pactor.module.json             # 可选：插件诊断页模块，basePath /console/plugins/acme
├── resource-catalog.yaml          # 可选：插件页面/诊断资源
├── src/server/
│   ├── contributions.ts           # 可选资源/消息声明
│   ├── component.ts               # inject ['nexmux.plugins']; 注册 ProviderAdapter/Middleware/Observer；返回清理
│   └── acme-adapter.ts
├── src/client/                    # 可选页面组件/动作
└── test/                          # 契约测试（注册/清理/超时/错误）
```

插件组件注册示例（概念）：

```ts
export const inject = ['nexmux.plugins'] as const
export function apply(ctx: Context): () => void {
  const plugins = ctx.get('nexmux.plugins') as NexmuxPluginRegistry
  const unregisterAdapter = plugins.providerAdapters.register('acme-chat', acmeAdapter)
  const unregisterObserver = plugins.observers.register(acmeObserver)
  return () => {
    unregisterObserver()
    unregisterAdapter()
  }
}
```

## 6. 阶段落地与验收

| 阶段 | 工作 | 验收 |
| --- | --- | --- |
| 第一阶段（当前） | `nexmux.console` 扩展 + Pactor 页面；无插件 registry | 现有扩展 validate/pack/install/plan/apply 与契约测试通过；`extension.yaml` 四文件一致 |
| 第二阶段 | `nm-core` 插件契约与 `nm-runtime` registry 骨架；内置协议适配器/策略通过 registry 注册（即使无第三方插件） | 网关管线可经 registry 调用内置 adapter/strategy；生命周期清理测试通过 |
| 第三阶段 | Observer 接入采集/指标；PricingRule 接入计费；Middleware 诊断统计 | Observer 丢弃不阻塞响应测试；计费快照与 pricing 规则测试 |
| 第四阶段 | 插件配置注入补齐；第三方示例插件；插件中心诊断页 | 示例插件经 `validate → pack → install → plan → apply → restart` 生效；hook 超时/异常/熔断测试通过；插件失败不影响核心链路 |
| 第五阶段 | 多扩展兼容矩阵、签名/lock 校验、生产权限 | 生产扩展签名校验与回滚演练通过；插件诊断/告警接入监控 |

## 7. 关联文档

- [整体架构](./01-overall-architecture.md) · [模块与包结构](./03-module-and-package-structure.md) · [接口与契约](./04-api-and-interface-design.md)
- [模型调用技术方案](./09-model-invocation-design.md) · [熔断限流](./11-circuit-breaker-and-rate-limiting.md) · [监控体系](./06-monitoring-design.md) · [安全与权限](./10-security-and-permissions.md) · [开发规范](./12-development-standards.md)
