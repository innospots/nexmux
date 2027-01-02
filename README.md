# Nexmux

Nexmux 是一个企业级模型网关与 Model Console：统一管理上游模型供应商、逻辑模型、路由、客户端凭证与调用治理，并对外提供 OpenAI 兼容的模型调用入口。

## 当前状态

本仓库正在基于 [Comlino](../comlino)（TypeScript 全栈扩展框架）与 [Pactor](../pactor)（Server-Driven UI 运行时）重构，分支为 `refactor/comlino`。

- 旧 Java（Maven / Spring / H2）技术栈与 `nexmux-ui`（Next.js）已归档到 [`archive/legacy/`](./archive/legacy/)，**只读参考**，不参与构建、测试与发布。
- 第一、第二、第三阶段已完成（2027-01-02）：
  - `packages/nm-core`：15 张 `nm_` 业务表、SQLite/MySQL/PostgreSQL 三方言迁移与 live 实测、仓储与领域服务、计费/对账/告警/rollup/明细日志/插件实例服务；
  - `packages/nm-console`：真实 `/api/d/**` 端点、Comlino Admin IAM/Audit/Settings 鉴权、resource/internal 资源声明、插件中心/诊断与导出能力，已删除 MockStore 与 mock 端点；
  - `packages/nm-runtime`：策略引擎（熔断/限流/配额/队列）、`/v1/chat/completions`、`/v1/responses`、`/v1/messages`、`/v1/embeddings`、`/v1/models` 网关、多协议适配、快照/计费/遥测/Trace、函数式插件宿主（适配器/Prompt 技能/Hook 隔离与熔断/OAuth/API Key 轮换/安装升级卸载与 lock 诊断）及官方插件（`default-providers`、`tools/builtin`、`web-search`、`privacy-search`、`prompt-skills`、`mcp-connector`）；
  - `apps/console`：管理面应用（Admin preset + Pactor host + 默认内嵌 `nm-runtime` 提供 `/v1/**`），登录页使用框架 `comlino.admin.login`（`/login`）与强制改密页 `comlino.admin.change-password`；默认角色/用户初始化 YAML 位于 `apps/console/config/bootstrap/{roles,users}.yaml`；
  - `apps/gateway`：独立数据面应用（仅装配 `nm-runtime`，通过服务 token 拉取内部配置快照）；已完成 Console 单应用内嵌与 Console+Gateway 分离双形态 `/v1/**` 契约验收；
  - 旧过渡壳 `apps/shell` 已删除。
- 第二阶段计划见 [`docs/superpowers/plans/2027-01-01-nexmux-phase2-admin-plan.md`](./docs/superpowers/plans/2027-01-01-nexmux-phase2-admin-plan.md)；第三阶段计划与勾选见 [`docs/superpowers/plans/2027-01-01-nexmux-phase3-production-plan.md`](./docs/superpowers/plans/2027-01-01-nexmux-phase3-production-plan.md)，验收记录见 [`docs/reports/2027-01-02-phase3-acceptance.md`](./docs/reports/2027-01-02-phase3-acceptance.md)，发布门禁与运维手册见 [`docs/operations/release-and-runbook.md`](./docs/operations/release-and-runbook.md)。仍为 `unverified` 的项目（Console 全栈真实 MySQL/PostgreSQL 权限矩阵、真实第三方 OAuth/MCP/搜索联调、真实网络容量压测、生产签名扩展制品流程）在验收报告第 5 节明确列明。

## 目标形态

```text
nexmux/
├── apps/
│   ├── console/            # 管理面（Admin realm）：Comlino Admin preset + Pactor host + 内嵌 nm-runtime（默认提供 /v1/**）
│   └── gateway/            # 数据面超轻量壳：仅装配 nm-runtime，通过 HTTP 内部快照拉取配置
├── packages/
│   ├── nm-core/            # 领域核心：实体/迁移/仓储/领域服务/安全/快照
│   ├── nm-console/         # 控制台扩展：Pactor 页面/客户端组件 + 真实 /api/d/** 端点
│   └── nm-runtime/         # 运行时：策略引擎、网关管线、协议适配、遥测、插件宿主
├── plugins/                # 函数式插件（manifest.yaml + 标准函数 + 标准 Schema + plugins.lock.yaml）
├── config/                 # 扩展期望状态与 lock（extensions.admin.yaml / extensions.admin.lock.yaml）
├── docs/                   # 重构方案、实施计划与新架构文档
├── scripts/                # 扩展打包/安装/apply 与插件 lock 脚本
└── archive/legacy/         # 旧代码与旧文档（只读）
```

依赖方向：

```text
apps/console ──▶ @nexmux/nm-console ──┐
     └────────▶ @nexmux/nm-runtime ──┤
apps/gateway ──▶ @nexmux/nm-runtime ──┴──▶ @nexmux/nm-core ──▶ @comlino/*（npm 版本依赖）
```

- `nm-console` 与 `nm-runtime` 互不依赖、互不 import；`nm-core` 不依赖 HTTP/UI。
- `apps/console` 为管理面组合根（默认内嵌 runtime，单应用即可同时提供 `/console` 页面、`/api/d/**` 与 `/v1/**`）；`apps/gateway` 仅作超轻量数据面壳，两种部署共用同一套 `nm-runtime` 实现与契约测试。
- 不复制、不 fork Comlino 源码；以发布后的 `@comlino/*` 版本依赖接入。
- 技术基线：TypeScript strict ESM、Node 22 LTS、pnpm 11、Cordis + Fastify + MikroORM、Pactor。

## 技能使用（Agent 必读）

技能分前后端两条线，**后端用 Comlino 技能，前端用 Pactor 技能**。权威规范与细则以技能正文及其 `references/` 为准。

### 后端：Comlino 技能

- 本地相对目录：`../comlino/skills/`
- GitHub：<https://github.com/innospots/comlino/tree/main/skills>

| 技能 | 何时使用 | GitHub |
|---|---|---|
| `cml-design` | 需求/契约/数据/权限/页面/扩展方案设计，编码前必经 | <https://github.com/innospots/comlino/blob/main/skills/cml-design/SKILL.md> |
| `cml-dev` | 全部后端实现：应用装配、API、认证/权限、领域数据、扩展、安全 | <https://github.com/innospots/comlino/blob/main/skills/cml-dev/SKILL.md> |
| `cml-check` | 规范、测试、审查与提交前门禁，跨模块规则唯一来源 | <https://github.com/innospots/comlino/blob/main/skills/cml-check/SKILL.md> |
| `cml-scaffold` | 脚手架、扩展/领域生成、本地工作流与 CLI | <https://github.com/innospots/comlino/blob/main/skills/cml-scaffold/SKILL.md> |
| `cml-page` | Comlino 页面与 Web 规则：Pactor 页面/导航/模块、页面授权、页面数据源 | <https://github.com/innospots/comlino/blob/main/skills/cml-page/SKILL.md> |

### 前端：Pactor 技能

- 本地相对目录：`../pactor/skills/`；npm 包：`@pactor-app/skills`
- GitHub：<https://github.com/innospots/pactor/tree/main/skills>

| 技能 | 何时使用 | GitHub |
|---|---|---|
| `pactor-dsl` | 编写/修改 `*.page.yaml`：组件、表达式、动作、dataSources、主题、页面权限、sitemap/navigation | <https://github.com/innospots/pactor/blob/main/skills/pactor-dsl/SKILL.md> |
| `pactor-module` | **模块工程与打包（pack）**：`pactor.module.json`、`pactor module init/build/validate/pack`、Manifest、Shell 装配 | <https://github.com/innospots/pactor/blob/main/skills/pactor-module/SKILL.md> |
| `pactor-prd` | PRD/线框图 → 页面：新建工程脚手架或已有工程增量加页/改页（含 UI 计划、三层验收） | <https://github.com/innospots/pactor/blob/main/skills/pactor-prd/SKILL.md> |
| `pactor-project` | 新建 Pactor 工程/壳的模板选型与脚手架（`create-pactor-app`） | <https://github.com/innospots/pactor/blob/main/skills/pactor-project/SKILL.md> |

技能加载：优先读取本地同级仓库（`../comlino/skills/`、`../pactor/skills/`）；本地不存在时按上表 GitHub 地址获取，或将技能目录软链/安装到 Agent skills 目录（如 `.claude/skills`、`.cursor/skills`），也可 `pnpm add -D @pactor-app/skills` 后使用。

### 技能与工作的对应关系

- 新建/修改后端模块或契约：先 `cml-design` → `cml-dev` → `cml-check`。
- 新增/修改页面：`cml-page`（Comlino 装配、授权、资源码、数据源契约）+ `pactor-dsl`（DSL 语法与组件）；批量按线框图出页时用 `pactor-prd`。
- 新增/打包/装配模块：必须用 `pactor-module` 完成模块初始化、`pactor.module.json`、`build/validate/pack` 与 Shell 装配。
- 新建工程/壳：`pactor-project`（仅在新建 Pactor 独立工程时；本仓库的 `apps/console` / `apps/gateway` 为 Comlino 应用组合根，按 `cml-dev` 装配）。

## 开发规范要点

1. **先设计后编码**：先 `cml-design` 产出边界、契约、权限、数据、页面与测试方案，再实施。
2. **功能模块一律按 Cordis 插件模式开发与扩展**：后端业务能力以 Cordis component / extension 交付，不把业务堆进 `apps/console` / `apps/gateway` 或单一入口。三种边界要分清：
   - **Contribution**：在启动收集阶段纯声明资源、消息、i18n、设置、字典、导航、前端模块与迁移；`contribute(registrar)` 无副作用，不打开数据库、不启动定时器、不注册路由、不修改部署状态。
   - **Component**：在 Cordis 上下文中执行，依赖就绪后创建服务、注册端点并持有清理责任；每个 feature 拥有自己的 `src/<feature>/component.ts`，包级 `src/server/component.ts` 只做组合。
   - **Extension**：用 `extension.yaml` 打包 contributions、component 入口、targets、依赖与前端模块，是受信进程内代码而非沙箱。
   组件需声明 `inject`（真实 Cordis 服务依赖）与 `provides`（对外服务键），通过 `ctx.provide` 发布服务或返回清理函数；启动失败要传播，关闭时要释放定时器、监听器、资源。扩展的 Manifest 依赖与 Cordis `inject`/`provide` 是两张图，不能互相替代。详见 [`../comlino/skills/cml-dev/references/cordis-extensions.md`](../comlino/skills/cml-dev/references/cordis-extensions.md)（GitHub：<https://github.com/innospots/comlino/blob/main/skills/cml-dev/references/cordis-extensions.md>）。
3. **新建模块必须做完整工程结构建设**：先落目录骨架、清单与约定文件，再写业务代码。至少包含：
   - 包清单与 manifest：`package.json`、`tsconfig.json`、`extension.yaml`（ID、targets、依赖、生命周期）、`resource-catalog.yaml`；
   - 前端模块：`pactor.module.json`、`src/pages/sitemap.yaml`、`src/pages/<feature>/*.page.yaml`、`src/client/<feature>/{components,models,styles.css,<feature>.messages.ts}`、`src/client/index.tsx`；
   - 服务端：`src/server/<feature>/{domain,endpoint,mapper,service,repository}`、`component.ts`、`resources/i18n/<locale>.json`（第一阶段 mock 模式：仅 `src/server/<feature>/{domain,endpoint,mapper}` 与 `src/server/mock/`，不建 service/repository/entity）；
   - 数据：`migrations/{sqlite,mysql,postgresql}/`、实体/仓储/服务、`src/` 导出与 `index.ts`（**第一阶段不建数据库、不建迁移/实体/仓储/服务**，`nm-core`、`nm-runtime` 仅保留目录占位）；
   - 测试：包内 `test/`、页面/端点契约测试；
   - 接入：`config/extensions.admin.yaml` 期望状态、`extensions.admin.lock.yaml`、`apps/console` 装配与菜单引用。
4. **feature-first，禁止全局大桶**：按业务能力组织目录（`provider`、`model`、`route`、`access`、`ops`、`stats`、`audit`、`settings`、`debug` 等），禁止全局 `components/`、`endpoints/`、`pages/`、`services/`。
5. **边界约束**：`nm-console` / `nm-runtime` 互不依赖；`nm-core` 不含 HTTP/UI；`apps/console` / `apps/gateway` 只做应用组合根；扩展是插件，不 Fork 框架、不把业务写进框架包。
6. **后端规范**：端点统一走 `ApiRegistry`，一个端点文件一个路由；显式声明 `access`（`public` / `authenticated` / `resource` / `service` / `internal`）；全局表路由声明 `dataScope: { require: 'none', reason }` 并使用 `globalRepository`；业务错误用 `<Feature>Codes`；凭证加密、密钥与 IAM 复用 Comlino 能力；生产迁移独立执行，不依赖启动建表。
7. **前端规范**：页面 YAML 仅服务端保存；一级页面首块用 `PageHeader`，不写面包屑；表单用 `Form` + `Field`；列表操作列用文本链接；页面显式声明 `access`，菜单仅由 `apps/console` sitemap 定义；页面 API 与页面访问分别校验；客户端组件按 feature 分目录，不 import 服务端/Node/`@comlino/*` 内部；i18n 键覆盖全部支持语言。
8. **生命周期**：扩展遵循 `validate → pack → install → plan → apply → migrate → restart`；`plan` 无副作用，`apply` 只写 lock，不支持在线热装。
9. **质量门禁**：每批改动通过 `pnpm typecheck`、相关 `vitest`、`pnpm build`；涉及 schema、realm 或权限的改动追加对应的 schema/架构/浏览器验收，并在提交前执行 `cml-check`。

完整规范索引见 [`../comlino/skills/cml-check/references/README.md`](../comlino/skills/cml-check/references/README.md)（GitHub：<https://github.com/innospots/comlino/blob/main/skills/cml-check/references/README.md>）。

## 常用命令

> 本地环境配置：仓库只跟踪 `env.example` 模板；复制为 `env.sqlite`、`env.local` 或其他 `env.*` 后仅在本机生效（已被 `.gitignore` 忽略，禁止提交）：
>
> ```bash
> cp env.example env.sqlite
> pnpm --filter @nexmux/console-app exec tsx --env-file=../../env.sqlite src/server/dev.ts
> ```

```bash
pnpm install
pnpm setup          # 构建 nm-console → validate/pack/install/plan/apply 扩展（不执行 migrate）
pnpm dev            # setup + console dev（Vite middleware + API + 内嵌 runtime，单端口 8082，本地 SQLite，dev 默认账号 admin/pactor123）
pnpm dev:gateway    # 独立 gateway 应用（端口 8083，从 console 内部快照接口拉取配置）
pnpm typecheck
pnpm test
pnpm lint
pnpm build          # setup + console/gateway 生产构建（dist/web + dist/server）
pnpm start          # 生产模式启动 console dist/server/main.js（读取 config/extensions.admin.lock.yaml）
pnpm db:migrate     # 执行三方言迁移（按配置/COMLINO_PROFILE；生产使用编译产物 migrate-cli.js）
pnpm plugins:lock   # 重新计算 plugins/plugins.lock.yaml 摘要
pnpm load:test      # 运行压测与故障演练基线脚本（8 场景）
pnpm exec comlino extension validate packages/nm-console
pnpm exec comlino extension explain packages/nm-console
```

> 本地 dev 由 `apps/console` 的 `dev.ts` 在启动前执行迁移；生产环境先运行 `pnpm db:migrate`（三方言迁移文件在 `packages/nm-core/migrations`）再启动应用。

## 文档与归档

- 重构方案：[`docs/refactor-design.md`](./docs/refactor-design.md)
- 发布门禁与运维手册：[`docs/operations/release-and-runbook.md`](./docs/operations/release-and-runbook.md)
- 第三阶段验收报告：[`docs/reports/2027-01-02-phase3-acceptance.md`](./docs/reports/2027-01-02-phase3-acceptance.md)
- 第三阶段压测与故障演练报告：[`docs/reports/2027-01-02-phase3-load-test.md`](./docs/reports/2027-01-02-phase3-load-test.md)
- 旧代码归档：[`archive/legacy/code/`](./archive/legacy/code/)（只读）
- 旧文档归档：[`archive/legacy/docs/`](./archive/legacy/docs/)（只读）

## License

Licensed under the Apache License, Version 2.0. See [`LICENSE`](./LICENSE).
