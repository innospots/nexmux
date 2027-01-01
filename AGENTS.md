# AGENTS.md

Nexmux 是基于 Comlino + Pactor 的模型网关与 Model Console。服务端以 Cordis 为组件运行时，前端使用 Pactor 原生 Modules；业务通过扩展包装配，不 Fork 框架、不把业务写进框架包。

本仓库当前处于重构期（分支 `refactor/comlino`）：旧 Java 与 `nexmux-ui` 已归档在 `archive/legacy/`。第一、第二阶段已完成：`packages/nm-core`（15 张业务表/迁移/领域服务）、`packages/nm-console`（真实 `/api/d/**` 与页面）、`packages/nm-runtime`（策略/网关/协议/遥测/插件宿主）、`apps/console` 与 `apps/gateway` 两个应用（过渡壳 `apps/shell` 已删除）、函数式插件 `plugins/`。

**当前状态：第二阶段已完成，进入第三阶段生产化收口。** 管理端已接入真实 SQLite（本地 dev）/MySQL/PostgreSQL 表结构与 Comlino Admin IAM/Audit/Settings，Runtime 已提供 `/v1/chat/completions`、`/v1/responses`、`/v1/models` 与插件宿主；登录页使用框架 `comlino.admin.login`，默认角色/用户初始化文件为 `apps/console/config/bootstrap/{roles,users}.yaml`。目标生产架构、数据模型、接口与插件体系以 [docs/tech-design/README.md](docs/tech-design/README.md) 为准。

## 1. 先加载技能与规范

任何设计、开发、检查、脚手架、页面任务开始前，先按任务类型加载对应技能：

- **后端一律使用 Comlino 技能**：`../comlino/skills/` 下的 `cml-design`、`cml-dev`、`cml-check`、`cml-scaffold`、`cml-page`。
- **前端一律使用 Pactor 技能**：`../pactor/skills/`（或 `@pactor-app/skills`）下的 `pactor-dsl`、`pactor-module`、`pactor-prd`、`pactor-project`。

| 任务 | 必加载技能 |
|---|---|
| 需求设计、契约/数据/权限/页面/扩展方案 | `cml-design`（编码前必须完成并确认） |
| 后端实现：应用装配、API、认证/权限、领域数据、扩展、安全 | `cml-dev` |
| 脚手架、模块/扩展生成、CLI 与本地工作流 | `cml-scaffold` |
| Comlino 页面/Web 契约：Pactor 页面、导航、模块、页面授权、数据源 | `cml-page` |
| 页面 DSL：写/改 `*.page.yaml`、组件、表达式、动作、dataSources、主题、导航 | `pactor-dsl` |
| 模块工程与打包（pack）：`pactor.module.json`、`pactor module init/build/validate/pack`、Manifest、Shell 装配 | `pactor-module` |
| PRD/线框图批量出页或增量改页（含 UI 计划与验收） | `pactor-prd` |
| 新建 Pactor 独立工程/模板选型 | `pactor-project` |
| 评审、完整性/安全检查、提交前门禁 | `cml-check` |

组合规则：

- 后端任务（`nm-core`、`nm-console` 端点、`nm-runtime`、`apps/console`/`apps/gateway` 装配、扩展清单）：`cml-design` → `cml-dev` → `cml-check`；生成/脚手架相关用 `cml-scaffold`。
- 页面任务：同时遵守 `cml-page`（Comlino 装配、权限资源码、数据源契约、目录归属）与 `pactor-dsl`（DSL 语法与组件）；打包/装配模块必须用 `pactor-module`。
- 技能位置：Comlino 技能本地目录 `../comlino/skills/`，GitHub 根 <https://github.com/innospots/comlino/tree/main/skills>；Pactor 技能本地目录 `../pactor/skills/`（或 `@pactor-app/skills`），GitHub 根 <https://github.com/innospots/pactor/tree/main/skills>。
- 本地仓库不存在时，按各技能 GitHub 地址读取 `SKILL.md` 及其 `references/`；GitHub 上路径为 `skills/<skill>/SKILL.md`（如 <https://github.com/innospots/pactor/blob/main/skills/pactor-module/SKILL.md>、<https://github.com/innospots/comlino/blob/main/skills/cml-dev/SKILL.md>）。如已安装到 Agent skills 目录则直接按 skill id 加载。
- 技能 GitHub 地址索引：
  - Comlino：`cml-design` <https://github.com/innospots/comlino/blob/main/skills/cml-design/SKILL.md>、`cml-dev` <https://github.com/innospots/comlino/blob/main/skills/cml-dev/SKILL.md>、`cml-check` <https://github.com/innospots/comlino/blob/main/skills/cml-check/SKILL.md>、`cml-scaffold` <https://github.com/innospots/comlino/blob/main/skills/cml-scaffold/SKILL.md>、`cml-page` <https://github.com/innospots/comlino/blob/main/skills/cml-page/SKILL.md>。
  - Pactor：`pactor-dsl` <https://github.com/innospots/pactor/blob/main/skills/pactor-dsl/SKILL.md>、`pactor-module` <https://github.com/innospots/pactor/blob/main/skills/pactor-module/SKILL.md>、`pactor-prd` <https://github.com/innospots/pactor/blob/main/skills/pactor-prd/SKILL.md>、`pactor-project` <https://github.com/innospots/pactor/blob/main/skills/pactor-project/SKILL.md>。

规范唯一来源（技能正文引用，不在本文件重复定义冲突规则）：

- [跨模块约束](../comlino/skills/cml-check/references/standards.md)
- [代码与文件规范](../comlino/skills/cml-check/references/code-standards.md)
- [集成、权限与 OpenAPI](../comlino/skills/cml-check/references/integration-standards.md)
- [业务状态码](../comlino/skills/cml-check/references/status-codes.md)
- [测试标准](../comlino/skills/cml-check/references/testing.md)
- [数据库 Schema 版本管理](../comlino/skills/cml-check/references/database-schema.md)
- [Comlino 后端/页面规则：service / console / web / extensions / admin](../comlino/skills/cml-check/references/README.md)

> 本地没有 `../comlino` 时，将上述相对路径 `../comlino/` 替换为 `https://github.com/innospots/comlino/blob/main/` 即可访问同一文件。

权威顺序：当前源码与测试 > 技能及其 references > README/设计文档 > 通用框架惯例。文档与源码冲突时报告冲突，不臆造 API 或目录结构。

## 2. 工程结构与包边界

当前结构（见 `docs/tech-design/01`、`03`）：

```text
apps/console/                # 管理面（admin realm）：登录/布局/菜单/Pactor host + nm-console；默认内嵌 nm-runtime
apps/gateway/                # 数据面超轻量壳：仅装配 nm-runtime
packages/nm-core/            # 领域核心：实体、仓储、服务、迁移，无 HTTP/UI
packages/nm-console/         # 控制台：/api/d/** 端点 + Pactor 页面 + 客户端组件
packages/nm-runtime/         # 模型网关：/v1/**、调用管线、协议适配、快照、探活、配额/限流
config/                      # extensions.admin.yaml / extensions.admin.lock.yaml / extensions.standalone.yaml
docs/                        # 重构方案与新架构文档
archive/legacy/              # 旧代码与旧文档，只读参考
```

硬性约束：

- 依赖方向：`apps/console → nm-console/nm-runtime → nm-core → @comlino/*`；`apps/gateway → nm-runtime → nm-core → @comlino/*`。`nm-console` 与 `nm-runtime` 互不依赖、不得互相 import。
- `apps/console` / `apps/gateway` 只做应用组合根；登录页复用框架 `comlino.admin.login` + `comlino.admin.change-password`，默认角色/用户初始化在 `apps/console/config/bootstrap/{roles,users}.yaml`；业务端点、页面、客户端组件放 `packages/nm-console`、`packages/nm-core`、`packages/nm-runtime`。
- 领域按 feature-first 组织：`provider`、`model`、`route`、`access`、`ops`、`stats`、`settings`、`debug`、`plugin`、`shared`（审计/用户/角色/登录日志复用 Comlino 框架，不作为业务域）；禁止全局 `endpoints/`、`components/`、`pages/`、`services/` 大桶。
- Comlino 以发布后的 `@comlino/*` npm 版本依赖接入；禁止复制/fork Comlino 源码，禁止 `link:` 到框架源码，禁止内联未统一锁定的版本。
- 不保留 Java/Maven/Spring、Next.js 宿主与 H2；`archive/` 不得被 pnpm workspace、构建、测试或 CI 引用。
- 前端不新增 Next.js 壳，所有管理端页面迁入 `nm-console` 的 Pactor 模块。

## 3. 功能模块一律按 Cordis 插件模式开发

**强制要求**：新增或修改功能模块时，必须遵循 Cordis 插件/组件开发规范，以可装配的 Cordis component + extension 形式扩展能力，不得把业务逻辑写进 `apps/console` / `apps/gateway` 或少数入口文件，不得绕过插件体系私自全局注册服务或路由。

三类边界（详见 [Cordis components and extensions](../comlino/skills/cml-dev/references/cordis-extensions.md)，GitHub：<https://github.com/innospots/comlino/blob/main/skills/cml-dev/references/cordis-extensions.md>）：

| 概念 | 职责 | 约束 |
|---|---|---|
| **Contribution** | 启动收集阶段纯声明：资源、消息/i18n、设置、字典、导航、前端模块、迁移 | `contribute(registrar)` 无副作用；不打开数据库、不启动定时器、不注册 HTTP、不修改部署状态 |
| **Component** | 在 Cordis 上下文执行：创建服务、注册端点、持有清理 | 依赖就绪后运行；每个 feature 拥有 `component.ts`；包级入口只做组合 |
| **Extension** | 用 `extension.yaml` 打包 contributions、component 入口、targets、依赖、前端模块与迁移 | 受信进程内代码，不是沙箱；遵循不可变制品与 `plan/apply/migrate/restart` 生命周期 |

组件实现规范：

- 原生应用组件使用 `ComlinoComponentDefinition`：`id`、可选 `targets`、`inject`、`provides`、`config`、`priority` 与 `apply(ctx, runtime, config)`；可安装扩展入口也可以导出默认 Cordis 函数，并在函数上声明 `component.inject` / `component.provide`。
- `inject` 只声明真实依赖的 Cordis 服务键，不依赖数组顺序或未声明的上下文服务；`provides` 声明对外发布的服务键。
- 通过 `ctx.provide(key, service)` 发布服务并返回其 disposer 或清理函数；`apply` 期间创建的定时器、监听器、订阅、连接与部分初始化失败都必须清理，启动失败必须向上传播。
- **依赖两层分离**：扩展间依赖写 `extension.yaml` 的依赖声明；进程内服务依赖写 Cordis `inject`/`provides`。npm 导出不代表已安装或启动；`ctx.provide` 也不替代 manifest 依赖。
- 消费者通过 `ctx.get(key)` 使用提供方的公开服务契约（接口/模型/contract 导出），不得直接引用提供方内部仓库或私有目录，也不得假设提供方在当前 target 一定存在。
- 服务不依赖 Fastify；端点统一由所属 feature 通过 `ApiRegistry` 注册并声明 access/schema/资源码；服务层不感知 HTTP。
- 组件 `apply` 不执行数据库迁移、不激活其他扩展、不重启进程；迁移、激活与重启由部署流程通过 `comlino db migrate`、`plan/apply` 与重启完成。
- `extension.yaml` 的入口指向编译产物（如 `./dist/server/contributions.js`、`./dist/server/component.js`）；`extension` ID、包名、`pactor.module.json` 的模块 ID 与资源码前缀保持一致；跨文件契约变化后用 `comlino extension explain <dir>` 检查。
- 新功能需要被其他功能/扩展消费时，按 [business components](../comlino/skills/cml-dev/references/business-components.md)（GitHub：<https://github.com/innospots/comlino/blob/main/skills/cml-dev/references/business-components.md>）只导出真实需要的服务接口、模型与契约，保持 API 最小。

## 4. 新建模块必须完成工程结构建设

新建任何模块或扩展包（`nm-*` 或新增 `packages/<name>`）时，先通过 `cml-design` 明确边界与契约，再用 `cml-scaffold` / `pactor-module` 落完整骨架，最后才写业务代码。**不得跳过结构建设直接堆代码文件。**

**历史说明（第一阶段页面 + mock 已结束，以下为历史约束，当前代码已全面真实化）**：`nm-console` 是唯一业务扩展包，服务端只建 `src/server/mock/`（内存 store 与 fixtures）与 `src/server/<feature>/{domain/{request,vo},endpoint,mapper}`，端点返回 mock 数据；**不建** `migrations/`、`entity/`、`repository/`、`service/`、`database/` 配置与真实 IAM/Runtime（本地 SQLite 由迁移创建 15 张 `nm_` 表（原第一阶段例外已结束））。`nm-core`、`nm-runtime` 仅建占位目录与 README，不装配、不写业务代码。mock 端点仍须通过 Cordis 插件与 `ApiRegistry` 注册，并保持一个端点文件一个路由。

最小交付骨架（后续真实后端阶段完整适用）：

1. **包与清单**：`package.json`、`tsconfig.json`、`extension.yaml`（ID、版本、targets、依赖、生命周期）、`resource-catalog.yaml`（`catalogId`、域/功能模块/资源的本地化 `view`/`operation` 定义）。
2. **服务端结构**（`nm-core` / `nm-console` / `nm-runtime`）：
   - feature-first 目录：`src/<feature>/domain/{entity,model,request,vo,mapper,store,constant,status}/`、`repository/`、`service/`、`component.ts`、`index.ts`（仅 re-export）；
   - 控制台端点：`src/server/<feature>/{domain/request,domain/vo,endpoint,mapper}/`，一个端点文件一个路由，统一走 `ApiRegistry`；
   - 扩展入口 `src/server/component.ts` 只组合 feature component；服务端文案放 `resources/i18n/<locale>.json` 并注册；
   - 测试：`test/` 下的领域/服务/端点契约测试。
3. **前端结构**（`nm-console`）：
   - `pactor.module.json`（`id` 与 `extension.yaml`、包名、构建后 Manifest 一致；`basePath`、`yamlRoot`、`sitemap`、`clientEntry`、`publicDir` 指向真实路径）；
   - `src/pages/<feature>/*.page.yaml`、`src/pages/sitemap.yaml`（只声明页面路由；菜单只在 `apps/console` 的 sitemap）；
   - `src/client/<feature>/{components,models,styles.css,<feature>.messages.ts}` 与只做聚合的 `src/client/index.tsx`；
   - 模块构建与打包按 `pactor-module`：`pactor module init`（必要时 `--server`）→ `build` → `validate` → `pack`。
4. **数据与迁移**：`nm-core` 的 `migrations/{sqlite,mysql,postgresql}/` 三方言脚本、实体（3 位 `idPrefix`、审计列、索引）、仓储与全局表 `globalRepository` 用法；不手工修改已发布迁移。
5. **接入与期望状态**：更新 `config/extensions.admin.yaml`（声明 target 与版本），执行 `plan` / `apply` 生成并提交 `extensions.admin.lock.yaml`，在 `apps/console` 装配或菜单中引用；不改 `apps/console` 的业务逻辑来绕过扩展机制。
6. **文档**：更新本包 README/接口与权限说明（如有页面权限、资源码变化必须同步）。

扩展生命周期固定为：`validate → pack → install → plan → apply → migrate → restart`。`plan` 无副作用；`apply` 只写 lock，不迁移、不激活、不重启；不支持在线热装；扩展是受信进程内代码，不是沙箱。

## 5. 后端开发规范（Comlino）

以 `cml-dev` 及 `cml-check/references/` 为准，重点如下：

- **端点**：统一走 `ApiRegistry`，禁止裸 Fastify 路由；显式声明 `id/method/path/access/schema`，补 `summary/tags/successStatus`。Handler 顺序：认证 → 数据域/归属校验 → 资源授权 → schema → handler → 字段策略 → 审计。
- **访问级别**：`public`（匿名）、`authenticated`（仅登录）、`resource`（登录 + 资源）、`service`/`internal`（服务/系统身份）。`authenticated` 不代表业务权限；菜单可见性永远不是授权。
- **数据域**：nexmux 平台表均为全局表，路由声明 `dataScope: { require: 'none', reason }`；使用 `globalRepository` 并显式过滤；不得绕过仓储直接使用 `EntityManager`/`db.raw`。系统访问必须走带原因的审计入口。
- **领域分层**：Entity 只做持久化；Model 为不可变、realm/transport-neutral；Service 拥有规则、校验、事务与编排，返回 Model；VO 只放传输安全字段，Model → VO 在端点边界用纯函数映射；Request/VO/Mapper/常量分文件。
- **状态码**：业务错误使用 `<Feature>Codes`（`domain/status/`）与统一 HTTP 映射；框架码覆盖认证/权限/未找到/冲突/参数校验；Runtime 外部错误码按设计保持 `NMX*` 语义兼容。
- **认证与安全**：复用 Comlino Admin realm 的 Identity/IAM/Resource/Audit 与安全密钥能力；页面与 API 均声明资源码 `nexmux.<entity>:<action>`；凭证、AppKey 密钥不落日志、不返回明文；AppKey 校验与上游凭证加密遵循设计文档。
- **配置发布与快照**：Console 写配置 → 校验引用 → 写配置审计并标记快照缓存失效；快照以内容 hash `snapshotHash` 标识（不设 `config_revision` 表/全局修订号）；Runtime 从内存快照读取，`/v1` 热路径不逐条查询配置表；构建/校验失败不替换旧快照；回滚通过业务版本（路由/价格方案版本）生成新快照。
- **迁移与数据库**：三方言迁移齐全并测试；生产迁移由 `comlino db migrate` 独立执行，不依赖启动 `createSchema`；SQLite 本地、MySQL 生产、PostgreSQL 兼容。
- **命名**：目录/文件 kebab-case；实体 `<Feature>Entity`、Model `<Feature>Model`、请求 `<Action><Feature>Request`、VO `<Feature>Vo`、Repository/Service `<Feature>Repository/Service`、端点 `register<Action><Feature>Endpoint`、聚合器 `register-<feature>-endpoints.ts`；资源码 `<extension>.<entity>:<action>`，路由 ID `<extension>.<feature>.<action>`。服务端相对导入带 `.js`；禁止 `any`、`as never`、注释掉的代码与魔法字符串。

## 6. 前端开发规范（Pactor + Comlino Page）

以 `pactor-dsl`、`pactor-module` 与 `cml-page` 为准，重点如下：

- **YAML 只留服务端**，不得复制到 `public/`、`dist/` 或任何静态目录。
- **页面契约**：一级页面首块为 `PageHeader`，不写页面级面包屑；详情页返回按钮在前；页面显式声明 `access`（`public` 或 `resource`；缺省即私有/需登录；显式 `authenticated` 未实现）；页面授权与后端 API 授权相互独立、分别校验。
- **表单与列表**：一组「字段 + 校验 + 提交」的表单一律用 `Form` + `Field`（含搜索区 `Form layout: inline`），字段用 `props.name` 与字段级 `rules`，禁止散放控件手写校验；列表操作列用 `Button variant: link`，右对齐 `fitContent`；PRD/线框图场景遵循 `pactor-prd` 红线。
- **sitemap 与导航**：`apps/console` 的 sitemap 拥有菜单与布局；模块/页面包的 `sitemap.yaml` 只声明页面路由，`menus` 会被忽略；模块页面要在应用 sitemap 中以全局 `pageId`（`<moduleId>:<pageId>`）引用才可导航。
- **模块契约（pack）**：`pactor.module.json` 的 `id` 与扩展 `frontend.modules[].id`、打包后 Manifest 一致；`basePath` 稳定；`targets` 与扩展一致；Admin/Portal 模块不得互相引用；打包产物为 `dist-module/` 与 `*.tgz`，由 Shell/扩展流程装配。
- **客户端代码**：只跑浏览器，不 import Node API、ORM、服务端代码或 `@comlino/*` 后端内部；按 feature 分目录；组件 props 镜像端点 VO 但在本地声明；TSX 显式 `import React from 'react'`；`src/client/index.tsx` 只聚合实际存在的 feature 导出。
- **i18n**：消息键覆盖全部支持语言；`src/client/<feature>/<feature>.messages.ts` 放客户端文案，服务端文案放 `resources/i18n/<locale>.json`；页面 DSL 已登记字段可用 `$i18n{}`，普通客户端 props 使用 `t('key')`，不得把未解析的 `$i18n` 对象塞进普通客户端 props。
- **页面数据源**：`dataSources` 只使用真实端点 URL，与后端契约对齐；不要编造未声明的接口；页面与接口同时通过访问校验测试。

## 7. 构建、测试与门禁

目标工程初始化后，每批改动至少执行：

```bash
pnpm typecheck
pnpm vitest run <相关包/test>
pnpm build
```

按变更范围追加：

- schema/迁移：`pnpm schema:test` 或对应迁移测试（三方言）；
- 扩展/装配：扩展 `validate`、`plan` 预览，`pnpm lint:arch`（如有）；
- realm/权限/页面：`cml-check` 的浏览器验收与页面-API 契约测试；
- 提交前：`cml-check` 审查清单，`git diff --check`。

不把“构建成功”当作功能完成；页面、端点、权限、错误路径与清理都必须有对应测试/验证证据。第一阶段测试与本地工作流：

```bash
pnpm setup                       # 构建 nm-console → extension validate/pack/install/plan/apply
pnpm --filter @nexmux/nm-console test   # mock 端点 + 页面/扩展契约测试
pnpm --filter @nexmux/console-app test  # 管理面 + 内嵌 runtime 集成测试
pnpm typecheck && pnpm test && pnpm build
pnpm dev                         # setup + console dev（8082，本地 SQLite dev 默认账号 admin/pactor123）
```

- 模块 `basePath` 为 `/console`，页面路由相对 `/console`；应用级菜单仅在 `apps/console/src/server/yaml/sitemap.yaml`，引用全局 `pageId: nexmux.console:<pageId>`。整体导航使用 Pactor 最新 `NavigationProvider`/`NavigationShell` 元素，配置来自 `@pactor-app/appearance`；`外观与导航` 页面（`nexmux.console:appearance-settings`）持久化于 mock 端点 `/api/d/appearance-settings`。业务菜单采用二级结构（模型与路由：供应商/路由/路由组/网关入口/网关入口模板；观测监控：路由监控/调用日志/用量与可用性；调试；系统）；原 `client` 对客户入口的场景统一以「网关入口」表述，路由组可通过 `/api/d/route-groups` 与发布端点下发到绑定网关入口，路由监控来自 `/api/d/route-monitor`。
- mock 端点统一在 `packages/nm-console/src/server/<feature>/endpoint/*.endpoint.ts` 一个文件一个路由注册，`src/server/component.ts` 为 Cordis 插件入口；mock 端点当前 `access: public`，写操作语义由内存 `MockStore` 模拟。
- 实施计划与验收记录见 `docs/superpowers/plans/2026-12-28-nexmux-phase1.md`。

## 8. 归档与提交约定

- `archive/legacy/` 是只读参考，不改动、不构建、不修复其中代码；需要查阅旧实现时直接读取。
- 不恢复 Java/Maven/Spring、H2 或 Next.js 宿主。
- 重构方案变更先更新 `docs/refactor-design.md` 再改实现；设计文档与实现保持同步。
- 提交信息使用 Conventional Commits（`feat`、`fix`、`docs`、`chore`、`refactor` 等），仅提交与本次任务相关的文件。
