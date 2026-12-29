# Nexmux 第一阶段（页面端优先 + 全量 Mock）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 按 `docs/refactor-design.md` 落地第一阶段：初始化 Comlino + Pactor pnpm workspace，搭建无数据库/无 IAM 的最小 `apps/shell`，在 `packages/nm-console` 中完成全部控制台页面迁移与 `/api/d/**` 全量 mock 接口，并通过 typecheck/test/build 与页面-接口契约验证。

**Architecture:** `apps/shell` 是唯一运行壳（Cordis 组合根 + `@comlino/web` Pactor 运行时 + `@comlino/service` API/HTTP），只负责壳层、布局与装配。`packages/nm-console` 同时是 Comlino fullstack 扩展和 Pactor 模块（`basePath: /console`）：服务端通过 Cordis 插件注册内存 mock 端点（无数据库、无实体/迁移/仓储/服务层），前端承载全部页面 YAML、客户端组件、动作、皮肤与 mock 数据。`packages/nm-core`、`packages/nm-runtime` 仅占位。`@comlino/*` 与 `@pactor-app/*` 使用根 workspace catalog 固定到 `0.5.1` / `1.76.0`，不 `link:`、不 vendor。

**Tech Stack:** TypeScript strict ESM、Node 22、pnpm workspace、Cordis、Fastify（经 `@comlino/service`）、Pactor 1.76、React 19、Vite 8、Vitest 3、YAML。

---

## Task 1: 工程骨架与 workspace

**Files:**
- Modify: `.gitignore`
- Create: `pnpm-workspace.yaml`, `package.json`, `tsconfig.base.json`, `tsconfig.json`, `vitest.config.ts`
- Create: `config/extensions.admin.yaml`, `config/extensions.admin.lock.yaml`（由 apply 生成并提交）
- Create: `packages/nm-core/README.md`, `packages/nm-runtime/README.md`
- Create: `scripts/install-extension.mjs`

- [x] `pnpm-workspace.yaml`：`apps/*`、`packages/*`，catalog 固定 `@comlino/*@0.5.1`、`@pactor-app/*@1.76.0`，overrides 统一 pactor 与 react。
- [x] 根 `package.json` 脚本：`setup`（build nm-console + extension pack/install/plan/apply）、`dev`、`build`、`typecheck`、`test`。
- [x] `tsconfig.base.json` 严格 ESM（strict、NodeNext、skipLibCheck），无路径映射到框架源码。
- [x] 不创建数据库/实体/迁移/仓储/服务目录。

## Task 2: 最小应用壳 `apps/shell`

**Files:**
- Create: `apps/shell/package.json`、`tsconfig.json`、`tsconfig.server.json`、`vite.config.ts`、`vitest.config.ts`、`index.html`
- Create: `apps/shell/config/application.dev.yaml`、`application.prod.yaml`（端口 8082，无 database/security）
- Create: `apps/shell/src/server/{app.ts,main.ts,dev.ts}`
- Create: `apps/shell/src/server/yaml/{sitemap.yaml,layouts/{admin,login,blank}.layout.yaml}`
- Create: `apps/shell/src/web/{main.tsx,host/App.tsx,host/http-adapter.ts,host/theme-switcher.tsx,styles.css,env.d.ts}`
- Create: `apps/shell/public/skins/{chenwunaifu,taijingshenlin,xuanzhimoyun}.css`
- Create: `apps/shell/test/app.test.ts`

- [x] `createNexmuxApp()`：load config → loadDeployment（lock/store 路径指向仓库根）→ `ComlinoApplication`，组件为 `apiComponent()`、`webComponent()`、`httpComponent({ authorizationPort: new DefaultDenyAuthorizationPort(), listen, static?, middleware? })`；`core.database=false`，无 DB 组件。
- [x] `main.ts` 生产入口提供 `dist/web` 静态资源；`dev.ts` 使用 Vite middleware 单端口 HMR。
- [x] `App.tsx`：`SitemapApp` + `mergeModuleExtensions(moduleExtensions)` + `createComlinoHttpAdapter()` + `@pactor-app/chart` 注册 + 壳层消息；`main.tsx` 将 `/` 重定向 `/console`。
- [x] 应用级 sitemap 仅定义菜单与布局（页面全部引用 `nexmux.console:<pageId>`），布局 `admin` 为壳层 Sidebar/SitemapMenu/Header/ThemeSwitcher/Content/PageOutlet。
- [x] 皮肤三套 CSS 放 shell public，主题切换组件按 Pactor 主题契约/本地持久化工作。
- [x] 冒烟测试：不监听端口创建应用、加载 `/api/sitemap`、含菜单与 `nexmux.console:dashboard`。

## Task 3: `packages/nm-console` 扩展与模块契约

**Files:**
- Create: `packages/nm-console/extension.yaml`、`package.json`、`pactor.module.json`、`resource-catalog.yaml`
- Create: `packages/nm-console/resources/i18n/{zh-CN,en-US}.json`
- Create: `packages/nm-console/tsconfig.{json,server,client,test}.json`、`vitest.config.ts`
- Create: `packages/nm-console/src/server/{contributions.ts,component.ts,resources.ts}`

- [x] id `nexmux.console`，version `0.1.0`，target `admin`，frontend module package `@nexmux/nm-console`，`basePath: /console`，`yamlRoot: src/pages`，`clientEntry: src/client/index.tsx`，`access.default: public`，`tailwind.enabled: true`。
- [x] `contributions.ts` 纯声明：注册资源码（`nexmux.console.<entity>:<action>`）与消息目录。
- [x] `src/server/component.ts` Cordis 插件（`inject: ['api']`）：创建 mock store，按 feature 注册端点，返回清理函数。
- [x] `pnpm --filter @nexmux/nm-console build` 成功；`comlino extension validate / explain` 通过。

## Task 4: Mock Store 与 fixtures

**Files:**
- Create: `packages/nm-console/src/server/mock/{store.ts,fixtures.ts,helpers.ts,clock.ts}` 及按 feature 拆分 fixtures 文件
- Create: 各 feature `src/server/<feature>/domain/{request,vo,mapper}`

- [x] 固定种子、确定性 ID/时间；重启恢复初始 fixtures。
- [x] fixtures 覆盖 provider/model/route/client/client-template/call-log/cost/audit/settings/stats/debug，字段形状对齐旧 UI 契约（参考 `archive/legacy/docs/docs/design/nexmux-ui-data-api-inventory.md`）。
- [x] store 支持列表筛选/分页计数、详情、创建、更新、启停、发布、回滚、删除、轮换 AppKey、更新授权/配额/限流、设置保存、调试调用追加模拟日志等变更语义。

## Task 5: `/api/d/**` mock 端点

**Files:** `packages/nm-console/src/server/<feature>/endpoint/*.endpoint.ts`（一个文件一个路由）+ `register-<feature>-endpoints.ts`

- [x] provider：`GET /api/d/providers`、`GET /api/d/providers/:code`、`GET /api/d/providers/:code/pull-models`、`GET /api/d/provider-options`、`POST /api/d/ops/provider-{create,save,delete,enable,disable,connection-test}`。
- [x] model：`GET /api/d/models`、`GET /api/d/models/:code`、`GET /api/d/model-options`、`POST /api/d/ops/model-{create,save,enable,disable,invoke-test}`、`DELETE /api/d/models/:id`。
- [x] route：`GET /api/d/routes`、`GET /api/d/routes/:code`、`POST /api/d/ops/route-{create,save,delete,publish,enable,disable}`，并补 `GET /api/d/routes/:code/versions`、`POST /api/d/routes/:code/rollback`、`POST /api/d/routes/:code/simulate` mock。
- [x] access：clients 与 client-templates 的列表/详情/created-clients/创建/更新/启停/rotate-app-key/route-grants/publish。
- [x] ops/stats/audit/settings：call-logs 列表与详情、request-log-model-options、costs 列表与详情、5 个 stats 端点、audit-logs 列表/详情/operators、service-settings GET/PUT。
- [x] debug：`POST /api/d/debug/model-invoke`、`POST /api/d/debug/client-invoke` 与两者 SSE `/stream`（模拟 delta + debug-meta + [DONE]），调用后追加 mock 调用日志。
- [x] 所有端点 `access: public`、显式 `id/method/path/summary/tags/schema`，统一 Comlino Result 信封与 404/409/422 分支。
- [x] mock 端点测试：列表筛选、详情 404、创建/冲突、更新/启停/发布/回滚、设置保存、调试调用、SSE 流。

## Task 6: 页面迁移与优化

**Files:**
- Create: `packages/nm-console/src/pages/sitemap.yaml`
- Create: `packages/nm-console/src/pages/{ops,provider,model,route,client,debug,audit}/*.page.yaml`（35 页，含 login/dashboard）
- Modify: `archive/legacy/code/nexmux-ui/src/server/yaml/**` 仅只读参考，不改动

- [x] 从归档 YAML 迁移全部页面，添加 `access: { type: public }`，移除页面级 `Breadcrumb`，统一 `PageHeader` 首块；详情页 `PageHeader` 前加返回链接。
- [x] 全部 `dataSources` 为 `type: http` 且 URL 对应 `/api/d/**`；导航/跳转路径经模块构建自动加 `/console` 前缀。
- [x] 模块 `sitemap.yaml` 声明全部页面路由（相对 basePath），app sitemap 引用全局 pageId 形成菜单/隐藏路由/activeMenu。
- [x] 页面-接口契约测试：扫描 `dataSources.request.url`、`util.request`/约定路径与 ApiRegistry 路由声明匹配。

## Task 7: 客户端组件、动作、样式与皮肤

**Files:**
- Create: `packages/nm-console/src/client/index.tsx`
- Create: `packages/nm-console/src/client/shared/{components,models,styles.css,shared.messages.ts}`
- Create: `packages/nm-console/src/client/<feature>/{components,models,styles.css,<feature>.messages.ts}`
- Create: `packages/nm-console/src/client/debug/{actions.ts,debug-data.ts}`

- [x] 迁移 shared 组件：ChipNode、ChipFilter、StatusBadge、LogStatus、DebugChat、CardLink、TextLink、StatusToggleIcon；CSS 自包含，不依赖 Next/Tailwind 构建，导航走 `useOptionalRenderer().engine.execute({action:'navigate'})`。
- [x] 迁移动作：debug、routeCandidates、clientRoutes、policy、util、providerModels；fetch 适配 Comlino Result 信封；调试 SSE 兼容 mock `/stream`。
- [x] 迁移旧 `globals.css` 壳层/业务样式与 `login.css` 到模块或壳样式；`src/client/index.tsx` 仅聚合实际 feature 导出。
- [x] i18n 消息覆盖 zh-CN/en-US。

## Task 8: 验收与收口

- [x] `pnpm install` 成功，`pnpm typecheck` 通过，`pnpm test` 全绿，`pnpm build` 成功。
- [x] `comlino extension validate / plan / apply` 通过并提交 `config/extensions.admin.lock.yaml`。
- [x] 核对无数据库/ORM/迁移/实体/仓储/服务/Runtime `/v1` 实现；`nm-core`/`nm-runtime` 仅占位且未装配。
- [x] 浏览器逐页冒烟（ego-browser）：壳首页、列表/详情/创建/编辑、筛选、调试台、设置页；记录结果。
- [x] 同步 README/AGENTS/`docs/refactor-design.md` 状态与实现一致。
