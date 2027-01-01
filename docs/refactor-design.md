# Nexmux 基于 Comlino 的重构方案设计

| 项 | 内容 |
|---|---|
| 状态 | 已实施（第一阶段：页面端优先 + 全量 mock 数据） |
| 日期 | 2026-12-28 |
| 分支 | `refactor/comlino`（基于 `develop`） |
| 输入 | 现有 `nexmux` Java 实现与 `nexmux-ui`、同级 `comlino` / `pactor` 框架工程 |
| 当前重点 | 重构第一阶段：基础框架工程搭建、页面端功能优化、全量 mock 数据 |

## 1. 背景

当前 `nexmux` 由四部分组成：

- `nexmux-bom`：产品 BOM；
- `nexmux-kernel`：纯 Java 产品内核，包含 `core`（Provider / Model / Route / Access / Ops / Stats / Audit / Settings / Debug / Shared）与 `inbound`（Runtime 入口、调用管线、协议适配、快照）；
- `nexmux-spring`：Spring Boot 组装与发行包；
- `nexmux-ui`：Next.js 16 + Pactor DSL 管理控制台。

`comlino` 是 TypeScript 全栈组合式扩展框架：服务端以 Cordis 组件为运行时，协议层基于 Fastify，持久化基于 MikroORM，前端使用 Pactor 原生 Modules；产品通过 `apps/<realm>` 壳与 `packages/<domain>-*` 扩展包装配，框架自身不内置业务域。

旧 Java 代码与旧文档已归档到 `archive/legacy/`，只读参考。本仓库进入第一阶段重构：**先做页面端功能优化**。由于页面原型与功能仍可能变化，后端真实接口与数据库结构暂不冻结，第一阶段页面全部使用 mock 数据，endpoint 接口与数据均由 mock 提供；真实后端、数据库、实体与 Runtime 网关在后续阶段再实现。

## 2. 重构阶段划分

| 阶段 | 目标 | 状态 |
|---|---|---|
| **第一阶段（当前）** | 搭建基础框架工程与目录；最小化应用服务可运行；页面端功能优化；页面与 `/api/d/**` 接口全部使用 mock 数据 | **本次实施范围** |
| 后续阶段 | 领域实体、数据库迁移、真实后端接口、IAM/权限、Runtime 网关、可观测与调试真实调用等 | 暂不实施，待页面定型后再设计 |

第一阶段明确不做：

- 不引入数据库（不配置连接、不建表、不写 DDL/迁移脚本）；
- 不迁移任何原始 Java 代码、核心实体类、Service/Repository/DAO；
- 不迁移旧库 `mux_*` 数据；
- 不实现真实 IAM/登录鉴权、真实上游调用、`/v1/**` 网关、快照/探活/配额/限流等 Runtime 能力；
- 不新增产品功能（仅对现有页面做功能优化与结构化迁移）。

## 3. 已确认决策

| 主题 | 决策 |
|---|---|
| comlino 引用方式 | 以发布后的 npm 版本依赖 `@comlino/*`，不用 `link:`，不 vendor 源码 |
| 应用壳 | `apps/` 下只有一个壳 `apps/shell`，第一阶段只运行最小化应用服务 |
| 包划分 | `packages/` 下保留三个包目录：`nm-core`、`nm-console`、`nm-runtime`；第一阶段仅 `nm-console` 承载页面与 mock 能力，`nm-core`/`nm-runtime` 只建目录骨架占位，不实现业务 |
| 第一阶段范围 | 页面端功能优化 + 全量 mock 数据；后端接口与数据库结构均不实现、不冻结 |
| 接口与数据 | 页面 `dataSources` 全部指向 `/api/d/**`；这些 endpoint 由 `nm-console` 的 mock Cordis 插件提供，数据来自内存 mock fixtures，无数据库 |
| 存量数据 | 不迁移旧数据 |
| 现有 UI | `nexmux-ui` 的页面与组件迁入 comlino Pactor 模块（`nm-console`），不保留 Next.js 宿主 |
| 归档范围 | 旧代码树 + 旧 `docs/` + 根目录全部 markdown 文档已归档在 `archive/legacy/`；根目录仅保留 `LICENSE`、`NOTICE`、`.gitignore`、`README.md`、`AGENTS.md`、`docs/`、`archive/` |
| 开发模式 | 功能模块遵循 Cordis 插件规范，以 component/extension 形式装配（详见 `README.md` 与 `AGENTS.md`） |

## 4. 分支、归档与当前仓库状态

- 分支：`refactor/comlino`（基于 `develop`）。
- 已归档：
  - `archive/legacy/code/`：`pom.xml`、`nexmux-bom`、`nexmux-kernel`、`nexmux-spring`、`nexmux-ui`、`scripts`、`.github`；
  - `archive/legacy/docs/`：根目录旧 markdown 文档与 `docs/` 全部旧文档。
- 已清理：`dist/`、`logs/`、`out/`、`.idea/`、`.openidea/`、各模块 `target/`、`nexmux-ui/node_modules/`、`.flattened-pom.xml`、`.DS_Store`。
- 归档只读：不参与 pnpm workspace、构建、测试、CI 与扩展打包；Java/Maven/Next.js 结构不再出现在根目录。

## 5. 第一阶段目标目录结构

```text
nexmux/
├── apps/
│   └── shell/                          # 唯一运行壳（admin realm）：最小可运行应用
│       ├── config/
│       │   ├── application.dev.yaml    # 无数据库、无真实安全预设的最小配置
│       │   └── application.prod.yaml   # 占位（第一阶段可不使用）
│       ├── src/
│       │   ├── server/
│       │   │   ├── app.ts              # 组合根：装配 Pactor host、mock 插件
│       │   │   └── main.ts             # 启动入口
│       │   └── web/                    # 登录/布局/外壳页面、Pactor host、主题入口
│       ├── public/
│       ├── test/                       # 最小应用启动与页面冒烟测试
│       ├── package.json
│       ├── tsconfig.json
│       └── vite.config.ts
├── packages/
│   ├── nm-console/                     # 第一阶段核心：页面 + 客户端组件 + mock 接口
│   │   ├── extension.yaml              # id: nexmux.console, targets: [admin]
│   │   ├── pactor.module.json          # Pactor 模块契约（id/basePath/yamlRoot/sitemap/clientEntry）
│   │   ├── package.json
│   │   ├── resource-catalog.yaml       # 页面资源码声明（第一阶段页面 access 以 public/mock 为主）
│   │   ├── src/
│   │   │   ├── server/
│   │   │   │   ├── mock/               # 内存 mock store 与各 feature fixtures
│   │   │   │   ├── <feature>/
│   │   │   │   │   ├── domain/{request,vo}/
│   │   │   │   │   ├── endpoint/       # 一个文件一个 /api/d/** 路由，返回 mock 数据
│   │   │   │   │   └── mapper/
│   │   │   │   └── component.ts        # Cordis mock 插件：注册 mock 端点与清理
│   │   │   ├── pages/
│   │   │   │   ├── <feature>/*.page.yaml
│   │   │   │   └── sitemap.yaml        # 只声明页面路由
│   │   │   └── client/
│   │   │       ├── <feature>/{components,models,styles.css,<feature>.messages.ts}
│   │   │       ├── shared/             # 通用组件（chip-filter、status-badge、debug-chat 等）
│   │   │       └── index.tsx           # 仅聚合 feature 导出
│   │   └── test/                       # 页面-接口契约测试、mock 端点测试
│   ├── nm-core/                        # 第一阶段仅占位目录（README/空骨架），无实体/服务/迁移
│   └── nm-runtime/                     # 第一阶段仅占位目录（README/空骨架），无网关实现
├── config/
│   ├── extensions.admin.yaml           # 声明 nexmux.console（mock 阶段）；nm-core/nm-runtime 暂不启用
│   └── extensions.admin.lock.yaml
├── docs/
│   └── refactor-design.md              # 本方案
├── scripts/                            # dev/build/typecheck/test 等最小脚本（如需）
├── archive/
│   └── legacy/{code,docs}/             # 只读归档
├── package.json
├── pnpm-workspace.yaml                 # packages: apps/*, packages/*
├── pnpm-lock.yaml
├── tsconfig.base.json
├── tsconfig.json
└── vitest.config.ts
```

第一阶段目录约束：

- **不创建** `database/`、`*/migrations/`、实体目录（`domain/entity`）、仓储/服务层（`repository/`、`service/`）以及任何 Drizzle/ORM/数据库配置。
- `nm-core` 与 `nm-runtime` 只创建占位目录与说明文件，不放入 Java 迁移代码、核心实体类或空壳业务实现；`config/extensions.admin.yaml` 第一阶段不启用二者。
- `apps/shell` 只做最小运行壳与页面宿主，不承载业务页面或 mock 数据实现。
- 页面、客户端组件、mock 端点全部放在 `packages/nm-console`，按 feature-first 组织。

## 6. 第一阶段架构与运行形态

### 6.1 最小可运行应用

```text
apps/shell（Cordis 应用，最小装配）
  ├── 配置加载：application.dev.yaml（无数据库、无 IAM/认证预设、无 HSM/邮件等外部依赖）
  ├── Pactor host：加载 nm-console 的 Pactor 模块，提供页面路由、sitemap、主题与静态资源
  ├── HTTP：通过 Comlino service/http 组件暴露单一端口（默认 8082，可配置）
  └── 装配 nexmux.console（Cordis 扩展组件）：注册 mock 端点

packages/nm-console
  ├── Cordis component：注入 api/service，在 apply 中通过 ApiRegistry 注册全部 mock 端点
  ├── 页面：Pactor *.page.yaml，dataSources 全部 http → /api/d/**
  └── 客户端：feature 级 React 组件、消息与样式
```

- 单一进程、单一 HTTP 端口，同源提供页面、`/api/d/**` mock 接口与静态资源。
- 不启用数据库组件、不执行迁移、不要求 `comlino db migrate`；启动不依赖外部服务。
- 第一阶段不启用真实身份与权限：`/api/d/**` mock 端点统一以最小可用方式开放（如 `public`），页面 `access` 以可打开为准；资源码先在 `resource-catalog.yaml` 与页面中保留声明，真实授权在后续阶段接入。
- Cordis 规范不变：mock 能力仍是 `nm-console` 的 Cordis 插件（component），通过 `inject` 声明依赖并在 `apply` 中注册端点/返回清理；mock store 的定时器或缓存如有创建，必须随卸载清理。

### 6.2 全量 mock 数据方案

| 项 | 设计 |
|---|---|
| Mock 载体 | `packages/nm-console/src/server/mock/`：按 feature 拆分的 fixtures（种子数据）与内存 store |
| 端点 | `src/server/<feature>/endpoint/*.endpoint.ts`，一个文件注册一个 `/api/d/**` 路由，统一走 `ApiRegistry` |
| 数据范围 | 覆盖全部页面的 dataSources 与交互：列表、详情、新增、编辑、启停、发布、回滚、授权配置、模板、设置、日志与成本查询、调试模拟、导出等 |
| 变更语义 | GET 返回 mock 列表/详情；POST/PUT/PATCH/DELETE 在内存 store 中模拟成功/校验失败/冲突/未找到等分支；进程重启后恢复初始 fixtures |
| 数据形态 | 字段与现有页面契约对齐即可，不追求旧 Java 后端/DDL 完全一致；页面原型变化时同步调整 fixtures 与端点，不产生数据库迁移负担 |
| 无状态依赖 | 不连接数据库、不访问真实上游供应商、不写日志文件；调试台返回模拟响应与 mock 调用日志 |
| 确定性 | fixtures 固定种子；时间、ID 可注入固定时钟/序列，测试可复现 |
| 隔离与安全 | mock 数据仅用于本地与演示；不包含真实密钥；不承诺真实 IAM/租户/配额执行 |

### 6.3 页面清单（第一阶段迁移与优化范围）

以旧 `nexmux-ui` 页面为基线迁移到 `packages/nm-console`，并做功能与交互优化：

| 菜单 | 页面 | 主要 mock 接口（概念路径） |
|---|---|---|
| 首页 | 仪表盘 `/` | `GET /api/d/stats-dashboard` |
| 模型资产 | 供应商列表/新增/详情/编辑 | `/api/d/providers/**`、`provider-options`、`pull-models`、连接测试 |
| 模型资产 | 模型列表/新增/详情/编辑 | `/api/d/models/**`、`model-options`、模型调用测试 |
| 模型路由 | 路由列表/新增/详情/编辑 | `/api/d/routes/**`、版本列表、回滚、模拟调用 |
| 访问治理 | 客户端列表/新建/详情/编辑 | `/api/d/clients/**`、启用/停用、Rotate Secret |
| 访问治理 | 客户端模板列表/新建/详情/编辑 | `/api/d/client-templates/**`、已创建客户端 |
| 运行管理 | 调用日志列表/详情 | `/api/d/call-logs/**`、`request-log-model-options` |
| 运行管理 | 模型用量、供应商用量、客户端用量 | `stats-model-usage`、`stats-provider-usage`、`stats-client-usage`、CSV 导出由 mock 生成 |
| 运行管理 | 可靠性、成本明细列表/详情 | `stats-provider-availability`、`/api/d/costs/**` |
| 调试台 | 客户端调试、模型调试 | `/api/d/debug/**`（返回模拟结果与模拟调用日志） |
| 系统管理 | 服务设置、审计列表/详情 | `/api/d/service-settings`、`/api/d/audit-logs/**`、`audit-operators` |

页面迁移要求：

- 页面 YAML 放 `src/pages/<feature>/`；`src/pages/sitemap.yaml` 只声明页面路由；菜单只在 `apps/shell` 的应用级 sitemap 定义。
- 现有自定义组件（chip-filter、status-badge、debug-chat、card-links、theme-switcher 等）迁入 `src/client/shared/` 或对应 feature；皮肤静态资源（晨雾奶芙、苔径深林、宣纸墨韵）迁入模块或壳的 `public/`。
- 页面使用 `PageHeader` 作为首块、列表操作列用文本链接、表单使用 `Form` + `Field` 等 Comlino/Pactor 页面规范；功能与原型可随时按最新要求调整。
- 页面 dataSources 与 mock 端点一一对应；端点缺失或形状不一致时先修 mock 契约与页面，不引入真实后端。
- 第一阶段不要求页面与旧 `nexmux-ui` 逐像素一致，允许按最新页面原型优化；以页面可用、交互闭环、mock 闭环为验收。

## 7. 包职责与边界（第一阶段）

### 7.1 依赖方向

```text
apps/shell ──▶ @nexmux/nm-console ──▶ @comlino/*（npm 版本）
（nm-core / nm-runtime 第一阶段为占位目录，不被装配）
```

- `nm-console` 不依赖 `nm-runtime`，`nm-runtime` 不依赖 `nm-console`；长期方向仍为二者仅依赖 `nm-core`。
- 第一阶段不得在 `nm-core`/`nm-runtime` 中创建实体、迁移、服务或 Runtime 管线代码；只保留目录与 README 占位，避免把未定型后端固化进工程。
- `@comlino/*` 与 `@pactor-app/*` 版本由根 `pnpm-workspace.yaml` 的 `catalog` / `overrides` 统一，`pnpm-lock.yaml` 锁定；初版基线对齐 comlino `0.5.x` 与 Pactor `1.76.x`。
- 技能归属不变：后端/Comlino 装配遵循 `../comlino/skills` 的 `cml-*` 技能；页面与模块打包遵循 `../pactor/skills` 的 `pactor-*` 技能（详见 README/AGENTS）。

### 7.2 `nm-console`（第一阶段唯一业务扩展包）

| 部分 | 第一阶段内容 |
|---|---|
| `src/pages` | 全部控制台页面 YAML 与 `sitemap.yaml`（页面路由声明） |
| `src/client` | 迁移并优化后的 feature 组件、模型、样式、i18n 消息、`index.tsx` 聚合 |
| `src/server/mock` | 各 feature 的 seed fixtures 与内存 store（列表、详情、统计、设置等） |
| `src/server/<feature>/endpoint` | mock `/api/d/**` 端点，一个文件一个路由 |
| `src/server/<feature>/domain/{request,vo}` | 仅 mock 契约所需的请求/响应类型，不映射数据库实体 |
| `src/server/component.ts` | Cordis 插件入口：注册 mock 端点、返回清理 |
| `extension.yaml` / `pactor.module.json` / `resource-catalog.yaml` | 扩展身份、targets、模块契约、资源目录（`nexmux.<entity>:<action>`） |

### 7.3 `nm-core` / `nm-runtime`（第一阶段占位）

- 只创建目录与 README 说明“后续阶段实现领域核心 / 模型网关”，不写实体、迁移、仓储、服务、Runtime 管线代码。
- 不加入 `config/extensions.admin.yaml` 的启用列表；不进入 `apps/shell` 的组件装配。
- 后续阶段再用 `cml-design` 重新评审契约、权限、数据模型与迁移方案。

## 8. 对外契约与权限（第一阶段口径）

- **页面/API 路径**：沿用 `/api/d/**` 概念路径，便于与旧功能清单逐页对照；路径与响应形状可随页面优化调整，mock 与页面同步即可。
- **页面数据源**：全部 `type: http`，不得 `type: service`；URL 必须对应存在的 mock 端点。
- **权限**：第一阶段不落地真实 IAM/登录校验；页面/端点先保留 access 声明与资源码占位，真实权限模型、资源码授权与审计在后续阶段设计并替换 mock。
- **Runtime `/v1/**`**：第一阶段不实现、不注册，外部模型调用与 OpenAI 兼容协议留到后续阶段。
- **错误语义**：mock 端点返回统一结构，覆盖成功、参数错误、未找到与冲突等分支；错误码规范后续按 Comlino 状态码标准收敛。
- **配置发布**：第一阶段不做真实配置快照与回滚；页面上“发布/回滚”等操作由 mock store 模拟并返回结果（目标快照以 `snapshotHash` 标识，见 `docs/tech-design/01`）。

## 9. 工程脚手架与构建

第一阶段工程初始化：

- pnpm workspace：`apps/*`、`packages/*`；根 `package.json` 提供 `dev`、`typecheck`、`test`、`build` 脚本。
- TypeScript strict ESM，Node 22 LTS，pnpm 11。
- `apps/shell`：最小 Cordis 应用配置（无 DB 组件），启动 Pactor host + `nexmux.console` mock 插件。
- `packages/nm-console`：四文件契约（`extension.yaml`、`package.json`、`pactor.module.json`、`resource-catalog.yaml`）+ 页面/客户端/mock 源码。
- Comlino 扩展生命周期沿用 `validate → pack → install → plan → apply`；第一阶段不执行 migrate；`plan` 无副作用，`apply` 只写 lock，重启生效。
- 文档与测试：`README.md`、`AGENTS.md` 已重写并指向本方案；各包 README 与页面-接口契约测试随实施补齐。

## 10. 第一阶段实施步骤与验收

| 步骤 | 内容 | 退出条件 |
|---|---|---|
| 1. 工程骨架 | 初始化根 workspace、tsconfig、vitest、scripts；创建 `apps/shell`、`packages/nm-console`、`packages/nm-core`（占位）、`packages/nm-runtime`（占位）、`config`、`docs` 目录与基础清单 | 目录完整；`pnpm install` 成功；不出现数据库/实体/迁移目录 |
| 2. 最小应用可运行 | 搭建 shell 最小 Cordis 应用（无数据库/无真实 IAM），接入 Pactor host 与静态资源；启动 `pnpm dev` 可打开外壳页面 | 本地启动成功，进程无数据库与外部依赖；冒烟测试通过 |
| 3. Mock 数据层 | 在 `nm-console` 实现 Cordis mock 插件、内存 store 与各 feature fixtures；按页面清单实现 `/api/d/**` mock 端点 | 所有页面所需 dataSources 均有 mock 端点；mock 端点测试覆盖成功/失败分支 |
| 4. 页面迁移与优化 | 从 `archive/legacy/code/nexmux-ui` 迁移页面 YAML、客户端组件、皮肤与 sitemap 到 `nm-console`；按最新要求优化页面交互，接入 mock 端点 | 全部页面可打开、主要交互（筛选/详情/新建/编辑/启停/调试/设置）mock 闭环；页面-接口契约测试通过 |
| 5. 验收与收口 | `pnpm typecheck`、`pnpm test`、`pnpm build`；浏览器逐页冒烟；核对无数据库/无 Java 迁移/无 Runtime 实现 | 门禁全绿；README/AGENTS/本方案与实现一致；记录 mock 范围与后续真实后端替换点 |

第一阶段验收清单（已完成，证据见实施计划与测试）：

- [x] 最小应用服务可在无数据库、无外部依赖下启动，页面与 mock 接口同源可用（`apps/shell/src/server/app.ts` 使用 `coreServices: false` + 最小 logging/i18n，仅装配 API/Web/HTTP；`apps/shell/test/app.test.ts`）。
- [x] 页面全部来自 `nm-console` 的 Pactor 页面与客户端组件，`apps/shell` 仅做壳（35 页迁移至 `packages/nm-console/src/pages/`，应用菜单在 `apps/shell/src/server/yaml/sitemap.yaml`）。
- [x] 所有 `/api/d/**` 返回 mock 数据，含列表/详情/统计/设置/调试/静态导出所需的读写行为（`packages/nm-console/src/server/<feature>/endpoint/` 共 65 条路由；`mock-endpoints.test.ts`、`contract.test.ts`）。
- [x] 仓库不存在数据库配置、DDL、迁移脚本、Entity/Repository/Service 与 Runtime `/v1` 实现（`src/server` 仅 `mock/` + feature `domain/endpoint/mapper`；contract 边界测试）。
- [x] `nm-core`、`nm-runtime` 仅占位，不启用、不装配（仅 README，`config/extensions.admin.yaml` 只启用 `nexmux.console`）。
- [x] 归档目录只读且不参与构建；技能与规范引用保持有效。

实施补充说明：

- Pactor 模块要求非根 `basePath`，`nm-console` 使用 `basePath: /console`；应用访问 `/` 时由 `apps/shell/src/web/main.tsx` 重定向到 `/console` 仪表盘，模块内导航在打包时自动加 `/console` 前缀（`CardLink` 组件同步处理）。
- Mock 端点当前统一 `access: public`，资源码先在 `resource-catalog.yaml` 与 `contributions.ts` 占位声明；真实 IAM/权限在后续阶段替换。
- 扩展生命周期：`pnpm setup` = 构建 `nm-console` → `validate/pack/install/plan/apply`（不执行 `migrate`），lock 写入 `config/extensions.admin.lock.yaml`，`apply` 不重启进程。

## 11. 后续阶段（暂不设计，待页面定型）

| 后续主题 | 说明 |
|---|---|
| 领域核心 `nm-core` | 基于最终页面与功能重新设计 entity/仓储/服务/状态码；全局表使用 Comlino `globalRepository` |
| 数据库 | 三方言迁移（SQLite/MySQL/PostgreSQL），生产迁移独立执行；不迁旧库数据 |
| 真实 Console API 与 IAM | 替换 mock 端点，接入 Comlino Admin IAM/Resource/Audit，资源码与页面权限落地 |
| Runtime 网关 `nm-runtime` | `/v1/**`、AppKey 鉴权、配额/限流、选路、协议适配、快照、探活、日志保留 |
| 可观测与调试 | 请求日志、成本、用量、可靠性与真实上游调试 |
| 拆壳 | 在业务包边界不变的前提下将 `nm-runtime` 迁入独立 `standalone` 壳进程 |

## 12. 风险与前置条件

| 风险/前置 | 影响 | 应对 |
|---|---|---|
| 页面原型/功能变化频繁 | mock 契约与 fixtures 随之变化 | 第一阶段刻意不固化数据库与实体；按 feature 维护 fixtures 与端点，页面-接口契约测试同步更新 |
| mock 与未来真实后端行为偏差 | 后续替换成本 | mock 端点按页面契约分组、统一响应结构；后续阶段逐 feature 替换并保留契约测试作为回归基线 |
| `@comlino/*` 尚未发布到 npm registry | 阶段 1 依赖无法解析 | 实施前完成 Comlino 发布流水线或私有 registry；nexmux 只消费固定版本，不改为 `link:` 或 vendor |
| 无数据库/无 IAM 下部分页面（登录、权限、审计写入）能力简化 | 页面行为不完整 | 第一阶段以 mock 模拟登录态/写操作结果；真实鉴权与持久化列为后续阶段 |
| 页面从 Next.js 迁入 Pactor 模块的差异 | 页面行为不完全一致 | 按页面清单逐项迁移验收，复用 Comlino `ui-shared` 与 Pactor 组件，复杂调试台自定义组件按 feature 收入 |
| `nm-core`/`nm-runtime` 过早固化实现 | 与后续页面定型冲突 | 第一阶段只建占位目录，禁止实体/迁移/服务/Runtime 代码进入 |

## 13. 本轮交付

- 分支：`refactor/comlino`。
- 文档：`docs/refactor-design.md`（本文件，第一阶段页面端 + 全量 mock 方案与实施状态）、`docs/superpowers/plans/2026-12-28-nexmux-phase1.md`（实施计划）。
- 工程：根 pnpm workspace + `apps/shell` 最小运行壳 + `packages/nm-console` 全量页面/客户端/内存 mock 端点 + `packages/nm-core`/`nm-runtime` 占位 + `config/extensions.admin.yaml` 与 `config/extensions.admin.lock.yaml`。
- 说明：第一阶段不引入数据库、不迁移 Java 代码/数据、不实现真实 IAM 与 Runtime `/v1` 网关；`README.md`、`AGENTS.md` 已同步第一阶段实现口径。


## 11. 补充记录（2026-12-28）

- Pactor 依赖统一升级至 `1.80.0`（含新增的 `@pactor-app/appearance`）。
- 本地启动按用户要求打开本地 SQLite 基线文件 `data/application.db`（WAL/外键 pragma），仅作为启动基线；无实体、无业务表、无迁移，页面数据仍来自 `nm-console` 内存 mock store。
- 应用整体导航改为 Pactor 最新导航元素：`apps/shell/src/web/host/navigation-shell.tsx` 使用 `NavigationProvider` + `NavigationShell`（`@pactor-app/ui/ui`），`admin.layout.yaml` 改为 `NexmuxAppShell` 布局。
- 新增「外观与导航」菜单与页面 `packages/nm-console/src/pages/settings/appearance-settings.page.yaml`（`/console/appearance-settings`），客户端通过 `@pactor-app/appearance/react` 的 `AppearanceStudio` 提供外观（颜色模式、主题皮肤、密度、字体）与导航（展开式/轨式/Dock、结构、容器背景等）设置；设置文档由 mock 端点 `GET/POST /api/d/appearance-settings` 读写，并由 `NexmuxAppearanceProvider` 应用到文档与导航。


### 菜单与监控重构（2026-12-29）

- 按用户新一轮反馈收敛菜单为两级：一级为 监控概览、模型与路由、观测监控、调试、系统；原独立「模型」菜单移除，模型管理收敛到供应商详情/拉取模型；配置功能保持轻量。
- 供应商支持「快速接入供应商」表单（仅必要字段），保留详情内模型拉取与模型引用检查。
- `client` 场景更名为「网关入口」：页面标题/菜单/路由路径（`/gateways`、`/gateway-templates`、`/gateway-debug`）及页面文案统一更名；网关入口数据扩展客户、路由组、网关类型、入口地址等字段（mock 端点内部路径保持兼容）。
- 新增路由组：`route-group-list/create/detail/edit` 页面与 `/api/d/route-groups` `list/read/create/save`、`POST /api/d/route-groups/:code/publish` mock 端点；支持策略模板、客户路由组、绑定网关入口与发布（发布时同步授权路由到网关入口 mock 数据）。
- 新增路由监控：`route-monitor` 页面与 `/api/d/route-monitor`，展示路由组健康、路由质量、24h 请求/成功率/延迟/Failover、网关入口与最近路由决策；路由组详情同时展示路由编排、绑定入口及最近决策。
- 网关入口模板页面强化为按客户类型预置模板（含目标客户类型、网关类型与路由组策略），用于为客户生成专属网关入口。
