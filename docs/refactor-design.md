# Nexmux 基于 Comlino 的重构方案设计

| 项 | 内容 |
|---|---|
| 状态 | 已确认（方案设计阶段，未进入实施） |
| 日期 | 2026-12-28 |
| 分支 | `refactor/comlino`（基于 `develop`） |
| 输入 | 现有 `nexmux` Java 实现与 `nexmux-ui`、同级 `comlino` 框架工程 |
| 产物 | 本文件；后续实施计划由独立 plan 承接 |

## 1. 背景

当前 `nexmux` 由四部分组成：

- `nexmux-bom`：产品 BOM；
- `nexmux-kernel`：纯 Java 产品内核，包含 `core`（Provider / Model / Route / Access / Ops / Stats / Audit / Settings / Debug / Shared）与 `inbound`（Runtime 入口、调用管线、协议适配、快照）；
- `nexmux-spring`：Spring Boot 组装与发行包；
- `nexmux-ui`：Next.js 16 + Pactor DSL 管理控制台。

`comlino` 是 TypeScript 全栈组合式扩展框架：服务端以 Cordis 组件为运行时，协议层基于 Fastify，持久化基于 MikroORM，前端使用 Pactor 原生 Modules；产品通过 `apps/<realm>` 壳与 `packages/<domain>-*` 扩展包装配，框架自身不内置业务域。

本次重构的目标是：在独立分支上，以已发布的 comlino npm 包为框架依赖，用 TypeScript 重建 nexmux，删除 Java 技术栈，并把旧代码与旧文档归档为只读参考。

## 2. 目标与非目标

### 2.1 目标

1. 从 `develop` 新建分支 `refactor/comlino`，保留既有工作区未提交改动不被覆盖。
2. 旧代码与旧文档全部移入 `archive/legacy/`，不再参与构建与 CI。
3. 重新规划目录结构，采用 comlino 的 pnpm workspace + 扩展包形态。
4. 以发布后的 `@comlino/*` 版本依赖取代本地源码引用，不复制、不 fork comlino。
5. 全量等价迁移现有能力：
   - Console 全部菜单页面、管理 API、审计、服务设置与调试台；
   - Runtime 的 `GET /v1/models`、`POST /v1/chat/completions`（含 SSE）、`POST /v1/responses`、`POST /v1/messages`、`POST /v1/embeddings`；
   - 配置发布/修订/回滚、内存快照、主动探活、配额校准、日志保留等运行语义。
6. 新建 `docs/` 目录并存放本重构方案文档。

### 2.2 非目标

- 本轮只建分支并编写方案文档，不搬迁代码、不删除模块、不初始化新工程。
- 不迁移旧库 `mux_*` 存量数据；目标部署使用全新数据库。
- 不新增产品能力：不引入多租户 Portal、不自助注册、不新增路由策略或协议。
- 不修改同级 `comlino` 仓库；comlino 能力缺口以框架侧独立议题记录，不在本仓库补丁式绕过。
- 不保留 Next.js 宿主，不保留 H2 数据库。

## 3. 已确认决策

| 主题 | 决策 |
|---|---|
| comlino 引用方式 | 以发布后的 npm 版本依赖 `@comlino/*`，不用 `link:`，不 vendor 源码 |
| 应用壳 | `apps/` 下只有一个壳 `apps/shell`，先同时集成 console 与 runtime，不拆进程 |
| 包划分 | `packages/` 下三个包：`nm-core`、`nm-console`、`nm-runtime` |
| 迁移范围 | 全量等价迁移（Console 页面/API + Runtime 协议/运行能力） |
| 存量数据 | 不迁移旧数据，新库新结构 |
| 现有 UI | nexmux-ui 的页面与组件全部迁入 comlino Pactor 模块（`nm-console`），不保留 Next.js |
| 归档范围 | 旧代码树 + 旧 `docs/` + 根目录全部 markdown 文档；新根目录仅保留 `LICENSE`、`.gitignore` 等非文档文件 |
| 本轮边界 | 仅建分支 + 写方案文档，不做归档搬迁与工程建设 |

## 4. 分支与归档方案

### 4.1 分支规则

- 新分支：`refactor/comlino`，基线 `develop`。
- 实施阶段所有归档搬迁、新工程初始化均在该分支提交；旧分支 `develop`、`main` 保持原状。

### 4.2 归档目录

实施阶段归档后的目标形态：

```text
archive/legacy/
├── code/
│   ├── pom.xml
│   ├── .flattened-pom.xml
│   ├── nexmux-bom/
│   ├── nexmux-kernel/
│   ├── nexmux-spring/
│   ├── nexmux-ui/
│   ├── scripts/
│   └── .github/
└── docs/
    ├── docs/                      # 原 docs/ 全部内容（含 images、archive、design）
    ├── README.md
    ├── AGENTS.md
    ├── CHANGELOG.md
    ├── CONTRIBUTING.md
    ├── CODE_OF_CONDUCT.md
    ├── SECURITY.md
    ├── SUPPORT.md
    └── RELEASE.md
```

规则：

- 源码、配置、脚本、`docs/` 与根目录 markdown 文档使用 `git mv` 迁移，保留历史。
- 构建产物与本地数据不入档：`dist/`、`logs/`、`out/`、`target/`、`.idea/`、`.openidea/`、`.gitignore` 中忽略的运行数据直接清理。
- `LICENSE`、`NOTICE` 保留在根目录，属于许可证与归属声明而非产品文档。
- `archive/` 是只读参考：不纳入 pnpm workspace、不参与构建/测试/CI 与扩展打包。
- Java 相关模块（`nexmux-bom`、`nexmux-kernel`、`nexmux-spring`、`pom.xml`）只存在于归档中，根目录不再有 Maven 结构。

## 5. 目标目录结构

```text
nexmux/
├── apps/
│   └── shell/                          # 唯一运行壳：admin realm，集成 console + runtime
│       ├── config/
│       │   ├── application.dev.yaml
│       │   ├── application.prod.yaml
│       │   └── bootstrap/
│       │       ├── roles.yaml
│       │       └── users.yaml
│       ├── public/
│       ├── src/
│       │   ├── server/                 # 登录、布局、应用级 sitemap、Pactor host、应用装配
│       │   └── web/
│       ├── test/
│       ├── package.json
│       ├── tsconfig.json
│       ├── tsconfig.server.json
│       ├── vite.config.ts
│       └── vitest.config.ts
├── packages/
│   ├── nm-core/                        # 领域核心（实体/仓储/服务/迁移），无 HTTP/UI
│   │   ├── extension.yaml              # id: nexmux.core, targets: [admin, standalone]
│   │   ├── package.json
│   │   ├── resource-catalog.yaml
│   │   ├── src/
│   │   │   ├── provider/ model/ route/ access/ ops/ stats/ audit/ settings/ debug/ shared/
│   │   │   ├── contract/               # 包级身份与领域契约汇总
│   │   │   ├── component.ts            # Cordis 服务装配
│   │   │   ├── contributions.ts        # entities / migrations / i18n
│   │   │   └── index.ts
│   │   ├── migrations/
│   │   │   ├── sqlite/
│   │   │   ├── mysql/
│   │   │   └── postgresql/
│   │   └── test/
│   ├── nm-console/                     # 控制台：/api/d/** 端点 + Pactor 页面 + 客户端组件
│   │   ├── extension.yaml              # id: nexmux.console, targets: [admin]
│   │   ├── pactor.module.json
│   │   ├── package.json
│   │   ├── resource-catalog.yaml
│   │   ├── src/
│   │   │   ├── server/
│   │   │   │   ├── <feature>/
│   │   │   │   │   ├── domain/{request,vo}/
│   │   │   │   │   ├── endpoint/
│   │   │   │   │   └── mapper/
│   │   │   │   ├── component.ts
│   │   │   │   └── resources.ts
│   │   │   ├── pages/
│   │   │   │   ├── <feature>/*.page.yaml
│   │   │   │   └── sitemap.yaml
│   │   │   └── client/
│   │   │       ├── <feature>/{components,models,styles.css,<feature>.messages.ts}
│   │   │       └── index.tsx
│   │   └── test/
│   └── nm-runtime/                     # 模型网关：/v1/**、管线、协议适配、快照、探活
│       ├── extension.yaml              # id: nexmux.runtime, targets: [admin, standalone]
│       ├── package.json
│       ├── resource-catalog.yaml
│       ├── src/
│       │   ├── ingress/                # /v1/** 入口与错误形状、x-request-id
│       │   ├── pipeline/               # 鉴权→授权→配额→限流→选路→上游→计量
│       │   ├── protocol/               # OpenAI Compatible Adapter 与操作级调用
│       │   ├── snapshot/               # 已发布配置快照加载与刷新
│       │   ├── health/                 # Binding 主动探活与健康状态
│       │   ├── quota/                  # 配额/限流校准与运行日志保留
│       │   ├── component.ts
│       │   └── index.ts
│       └── test/
├── config/
│   ├── extensions.admin.yaml           # 扩展期望状态（nexmux.core / nexmux.console / nexmux.runtime）
│   └── extensions.admin.lock.yaml
├── database/
│   └── README.md                       # 数据库方言、迁移命令与归属说明
├── docs/
│   ├── refactor-design.md              # 本方案
│   └── （后续架构、接入、运行文档）
├── archive/
│   └── legacy/{code,docs}/
├── scripts/                            # build / install-extensions / release / e2e 封装
├── extensions/                         # 安装后的不可变扩展制品（gitignore）
├── data/                               # 本地 SQLite 等运行数据（gitignore）
├── package.json
├── pnpm-workspace.yaml                 # packages: apps/*, packages/*
├── pnpm-lock.yaml
├── tsconfig.base.json
├── tsconfig.json
└── vitest.config.ts
```

说明：

- 单壳的目标 realm 为 `admin`，因此扩展期望状态文件为 `config/extensions.admin.yaml`。
- `nm-runtime` 的 targets 额外声明 `standalone`，为后续拆壳预留。
- 页面与客户端组件不放 `apps/shell`，全部放在 `packages/nm-console`；`apps/shell` 仅做 realm shell。
- 构建产物 `extensions/`、`data/`、`dist/`、`*.tsbuildinfo` 全部 gitignore。

## 6. 包职责与边界

### 6.1 依赖方向

```text
apps/shell ──▶ @nexmux/nm-console ──┐
           └──▶ @nexmux/nm-runtime ─┴──▶ @nexmux/nm-core ──▶ @comlino/*（npm 版本）
```

- `nm-console` 不依赖 `nm-runtime`，`nm-runtime` 不依赖 `nm-console`，二者互不 import。
- 二者均只依赖 `nm-core` 与 comlino 公开包；`nm-core` 不依赖任何 HTTP/UI 包。
- `apps/shell` 是唯一同时依赖三个包的组合根。
- `@comlino/*` 与 `@pactor-app/*` 版本由根 `pnpm-workspace.yaml` 的 `catalog` / `overrides` 统一，`pnpm-lock.yaml` 锁定；初版基线对齐 comlino `0.5.x` 与 Pactor `1.76.x`，升级只改一处。

### 6.2 `packages/nm-core`

拥有全部业务实体、仓储、领域服务、状态码与数据库迁移，feature-first：

| feature | 职责 | 来源（旧 Java） |
|---|---|---|
| `provider` | Provider、凭证加密与轮换、连接测试、上游模型目录拉取 | `core.provider` |
| `model` | Model、默认参数、主/扩展 Binding、分档定价与生命周期 | `core.model` |
| `route` | Route 草稿/发布规格、候选、选择器策略、修订、版本与回滚 | `core.route` |
| `access` | Client、AppKey、模板、配额与限流策略、策略修订 | `core.access` |
| `ops` | 请求日志、Pricing Snapshot、成本、日志保留清理 | `core.ops` |
| `stats` | Dashboard、模型/供应商/客户端用量、可靠性投影 | `core.stats` |
| `audit` | 配置审计、前后快照与 Diff | `core.audit` |
| `settings` | 全局服务设置与近实时缓存 | `core.settings` |
| `debug` | 客户端调试与模型调试的真实上游调用编排 | `core.debug` |
| `shared` | 状态码（`NMX*`）、JSON 工具、引用影响分析、通用值对象 | `core.shared` |

每个 feature 内部采用 comlino 分层：

```text
<feature>/
├── domain/{entity,model,request,vo,mapper,store,constant,status}/
├── repository/
├── service/
├── component.ts        # Cordis 装配
└── index.ts            # 仅 re-export
```

- 实体继承最窄基类；nexmux 平台配置与运行数据均为**全局表**，使用 `BaseEntity`/`GlobalEntity` 语义与 `globalRepository`，不引入 tenant/workspace/project 作用域。
- 凭证加密、密钥注入使用 comlino 安全与主密钥配置，不再自建 `NEXMUX_CREDENTIAL_SECRET` 实现。
- 迁移按 comlino 规范放在 `migrations/{sqlite,mysql,postgresql}/`，随 `nexmux.core` 扩展贡献加载。

### 6.3 `packages/nm-console`

拥有管理侧 HTTP 端点、Pactor 页面、客户端组件与资源目录，按 feature 对应现有菜单：

| feature | 页面 | 管理 API（概念路径） |
|---|---|---|
| `dashboard` | `/` | `GET /api/d/stats-dashboard` |
| `provider` | `/providers`、`/providers/new`、`/providers/:code`、`/providers/:code/edit` | `/api/d/providers/**`、`/api/d/provider-options` |
| `model` | `/models`、`/models/new`、`/models/:code`、`/models/:code/edit` | `/api/d/models/**`、`/api/d/model-options` |
| `route` | `/routes`、`/routes/new`、`/routes/:code`、`/routes/:code/edit` | `/api/d/routes/**`（含 versions、rollback、模拟调用） |
| `client` | `/clients`、`/clients/new`、`/clients/:code`、`/clients/:code/edit` | `/api/d/clients/**` |
| `client-template` | `/client-templates`、`/client-templates/new`、`/client-templates/:code`、`/client-templates/:code/edit` | `/api/d/client-templates/**` |
| `call-log` | `/call-logs`、`/call-logs/:id` | `/api/d/call-logs/**`、`/api/d/request-log-model-options` |
| `usage` | `/model-usage`、`/provider-usage`、`/client-usage` | `/api/d/stats-model-usage`、`/api/d/stats-provider-usage`、`/api/d/stats-client-usage` |
| `reliability` | `/provider-availability` | `/api/d/stats-provider-availability` |
| `cost` | `/costs`、`/costs/:id` | `/api/d/costs/**` |
| `debug` | `/client-debug`、`/model-debug` | `/api/d/debug/**` |
| `settings` | `/service-settings` | `/api/d/service-settings` |
| `config-audit` | `/audit`、`/audit/:id` | `/api/d/audit-logs/**`、`/api/d/audit-operators` |

- 一个端点文件只注册一个路由，统一走 `ApiRegistry`，显式声明 `id / method / path / access / schema / summary / tags`。
- 页面显式声明 `access`（`resource` 或 `public` 仅登录页），菜单只在 `apps/shell` 的 sitemap 定义，页面包 `src/pages/sitemap.yaml` 只声明页面路由。
- 客户端组件从 `nexmux-ui` 迁移：`src/pactor/components`、自定义 action、调试台、语法高亮等按 feature 拆入 `src/client/<feature>/components`；皮肤与公共静态资源迁入 `nm-console/public` 或 shell。
- 原 `nexmux-ui/app/api/d/[...parts]` 转发层删除，由 `nm-console` 端点直接承载，无中间代理。

### 6.4 `packages/nm-runtime`

拥有模型网关数据面：

| 模块 | 职责 | 来源（旧 Java） |
|---|---|---|
| `ingress` | `/v1/**` 路由入口、协议形状、错误映射、`x-request-id` 对齐 | `inbound.ingress` |
| `pipeline` | AppKey 校验 → 路由授权 → 配额 → 限流 → 选路 → 上游调用 → 计量 | `inbound.pipeline` |
| `protocol` | OpenAI Compatible 适配、Chat Completions 非流式/SSE、Responses/Messages/Embeddings 非流式；其他上游协议明确拒绝 | `inbound.protocol` |
| `snapshot` | 已发布 Route / Client / Model / Provider 内存快照，启动加载与周期刷新 | `inbound.runtime` |
| `health` | Binding 主动探活、健康状态与延迟分级 | `inbound.runtime` |
| `quota` | 配额与运行日志校准、限流窗口、日志保留调度 | `inbound.runtime` |

`/v1/**` 的 AppKey 鉴权不走 comlino 浏览器会话：端点通过 `ApiRegistry` 以 `service` 访问级别注册并接入 nexmux AppKey 鉴权端口（自定义 Credential/Authentication 适配），不绕过 `ApiRegistry` 直接注册裸 Fastify 路由。

## 7. 对外契约、权限与资源码

### 7.1 Runtime 外部契约（保持兼容）

- 路径、方法、请求/响应 JSON 结构、SSE 行为与现有实现一致。
- 错误码沿用现有语义：如 `NMX040002`（AppKey 缺失/无效/Client 停用过期，401）、`NMX040003`（Route 未授权，403）、`NMX130002`（Alias 未发布/Ingress 不匹配，404）、`NMX020005`（无可用候选，503）、`NMX100001`（配额超限，429）、`NMX100002`（限流，429 + `Retry-After`）、`NMX060001`（上游 5xx/网络/超时，502）、`NMX010001`（不支持 Tools/协议，400）。
- 上游 4xx 原样透传；`x-request-id` 与请求日志 `request_id` 一致。

### 7.2 Console API 与权限

- 概念路径保留 `/api/d/**`，便于与旧功能清单逐页对照验收；响应封装、分页与错误码按 comlino 规范收敛，页面数据源随 `nm-console` 同步改造。
- 身份与权限复用 comlino Admin realm：`Identity`、`IAM`、`Resource`、`Navigation`、`Audit` 预设；`bootstrap/{roles,users}.yaml` 初始化管理员与只读角色（对应旧 `admin` / `guest` 演示角色）。
- 资源码统一为 `nexmux.<entity>:<action>`（如 `nexmux.provider:read`、`nexmux.route:publish`、`nexmux.client:rotate-secret`、`nexmux.settings:update`），由 `nm-console` 的 `resource-catalog.yaml` 声明一次；端点 `access: resource` 与页面 `scope` 使用同一资源码，二者分别校验。
- 业务配置审计（前后快照、Diff）仍由 `nexmux.core` 的 `audit` 域拥有，不替代 comlino 框架级操作审计。

## 8. 数据与迁移策略

- 不迁移旧库数据；旧 `mux_*` 数据只留在归档参考与旧部署库中。
- 表结构与实体按 comlino 规范重新设计，沿用 `mux_` 业务前缀与核心对象映射，便于对照旧文档：

| 旧表 | 新归属实体 |
|---|---|
| `mux_provider` / `mux_provider_credential` | `Provider` 及其凭证字段/关联实体 |
| `mux_model` | `Model`（含默认参数、Binding、定价） |
| `mux_route` | `Route`（草稿规格、已发布规格、版本） |
| `mux_client` / `mux_client_template` | `Client` / `ClientTemplate`（授权、配额、限流、策略修订） |
| `mux_platform_setting` | `PlatformSetting` |
| `mux_config_audit_log` | `ConfigAuditLog` |
| `mux_request_log` | `RequestLog`（含 Pricing Snapshot、金额字段） |
| `mux_binding_health` | `BindingHealth` |

- 每个实体按 comlino 实体规范声明主键（3 位 `idPrefix`）、审计列与索引；金额字段保留 `standard_usd`、`billing_usd`、`cost_usd` 语义。
- 三方言（SQLite / MySQL / PostgreSQL）迁移脚本由各包 `migrations/` 提供，生产迁移通过 `comlino db migrate` 独立执行，不依赖应用启动 `createSchema`。
- 本地默认 SQLite；生产推荐 MySQL，兼容 PostgreSQL。

## 9. 运行形态：单壳集成与后续拆分

### 9.1 现阶段（单壳）

- 一个 Cordis 应用进程（`apps/shell`，admin realm），一个 HTTP 端口（默认 `8082`，可配置），同源提供控制台 UI、`/api/d/**`、`/v1/**`。
- 启动时加载 `nexmux.core` → `nexmux.console` → `nexmux.runtime`，Runtime 初始化快照并启动探活/校准/清理调度。
- 配置发布语义保持：Console 写配置 → 校验引用 → 递增 `config_revision` → 写配置审计；Runtime 从内存快照读取（周期刷新 + 发布后失效），`/v1` 热路径不逐条查询配置表；发布失败不回写旧快照。
- Prompt/Response 策略与超时等设置通过近实时设置缓存读取，不等待完整路由快照。

### 9.2 后续拆分（预留，不在本次实施）

拆分时仅新增壳，不改业务包：

```text
apps/console（admin）     ──▶ nm-console ──▶ nm-core
apps/runtime（standalone）──▶ nm-runtime ──▶ nm-core
```

- `config/extensions.console.yaml` 与 `config/extensions.runtime.yaml` 分别声明扩展目标。
- `nm-runtime` 已声明 `standalone` target，直接可被独立壳装配。
- 两个进程共享同一数据库与快照轮询机制，恢复“Console 离线不影响已加载流量”的隔离语义。

## 10. 配置、构建与发布

- 应用配置：`apps/shell/config/application.{dev,prod}.yaml`；敏感值由环境变量注入（comlino 主密钥、认证密钥、数据库连接）。
- 扩展编排：`pnpm build` 打包三个扩展 → 安装到 `extensions/` → `plan` / `apply` 写入 `config/extensions.admin.lock.yaml` → 重启生效；不支持在线热装。
- 发布：`comlino release` 产出单壳 tgz 与 SHA-256，`scripts/` 补充服务启停脚本与本地/生产启动封装。
- 环境基线：Node 22 LTS、pnpm 11.x、TypeScript strict ESM。

## 11. 实施阶段与验收

| 阶段 | 内容 | 退出条件 |
|---|---|---|
| 0 分支与归档 | `git mv` 旧代码/旧文档到 `archive/legacy/`，清理根目录，搭建新 workspace 骨架 | 根目录无 Java/Next.js 遗留；归档不被构建；`pnpm install` 通过 |
| 1 工程骨架 | comlino 依赖接入、`apps/shell`、三扩展包清单与锁文件、Admin 登录/IAM/资源目录、迁移基线 | 空壳可启动，登录可用，迁移可执行，`pnpm build`/`test`/`typecheck` 通过 |
| 2 配置域切片 | Provider → Model → Route → Client/模板 → Settings 的 core 服务、`/api/d` 端点、Pactor 页面与配置审计 | 所有配置页可完成增删改查/发布/回滚，页面-API 契约测试通过 |
| 3 Runtime 等价 | 调用管线、AppKey 鉴权、配额/限流、选路、协议适配、快照/探活/保留、`/v1/**` | 旧错误码与流式行为契约测试通过，端测重点项复现通过 |
| 4 可观测与调试 | 请求日志、成本、用量、可靠性、Dashboard、客户端/模型调试台 | 对应页面与导出 CSV/下钻可用 |
| 5 等价验收与拆分预案 | 旧 100 个端测检查点逐项映射、发布包验证、双壳拆分操作手册 | 等价矩阵全部有结论（PASS 或记录差异并确认），发布脚本可用 |

验收口径：

- 功能等价以旧 `docs/nexmux-functional-catalog.md` 页面清单与 `docs/nexmux-console-runtime-e2e-plan.md` 100 个检查点为基线，迁移期间随新仓库另建等价矩阵。
- 测试分层：domain/service 单元测试、端点与 OpenAPI 契约测试、迁移三方言测试、页面-API 契约测试、端到端冒烟。
- 不再保留旧后端 340 个 Java 测试本身，但测试场景逐项对应到 TypeScript 测试。

## 12. 风险与前置条件

| 风险/前置 | 影响 | 应对 |
|---|---|---|
| `@comlino/*` 尚未发布到 npm registry | 阶段 1 依赖无法解析 | 实施前完成 comlino 发布流水线或私有 registry；nexmux 只消费固定版本，不改为 `link:` 或 vendor |
| comlino 能力需覆盖 nexmux 特有场景（AppKey/service 鉴权、SSE、自定义 Pactor 客户端组件、动态资源） | 可能阻塞阶段 3/4 | 阶段 1 做能力验证 spike，缺口记录为 comlino 上游议题并纳入版本升级计划 |
| 单壳同进程下控制台故障可能影响网关流量 | 可用性隔离弱于旧双进程 | 先交付单壳；按第 9.2 节拆分预案，在业务包边界已隔离的前提下拆壳成本可控 |
| Next.js 定制组件迁移到 Pactor 模块的差异 | 页面行为不完全一致 | 逐页建立迁移验收项，优先复用 comlino `ui-shared` 与 Pactor 原生组件，仅对复杂调试台保留自定义客户端组件 |
| 数据库从 H2 改为 SQLite/MySQL/PostgreSQL | 方言差异 | 迁移脚本三方言齐全并由方言测试覆盖；本地 SQLite、生产 MySQL 演练 |
| 旧数据不迁移 | 旧环境数据不可继续使用 | 方案明确全新部署；旧数据保留在归档与旧部署库，只读可查 |

## 13. 本轮交付

- 分支：`refactor/comlino`（基于 `develop`）。
- 文档：`docs/refactor-design.md`（本文件）。
- 未改动任何现有代码、文档与旧 `.gitignore` 工作区改动。
