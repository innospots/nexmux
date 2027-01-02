# @nexmux/nm-console

Nexmux Model Console 业务扩展包：同时是 Comlino fullstack 扩展（`nexmux.console`）与 Pactor 模块（`basePath: /console`）。全部 `/api/d/**` 端点均由 `ConsoleRuntime` + `@nexmux/nm-core` 真实领域服务与 MikroORM 实体支撑（本地 dev 使用 SQLite，测试/生产使用 MySQL/PostgreSQL），不包含内存 MockStore 或固定种子数据。

## 包内结构

```text
packages/nm-console/
├── extension.yaml            # 扩展身份、admin target、后端入口与前端模块声明
├── pactor.module.json        # Pactor 模块契约（id / basePath / yamlRoot / clientEntry）
├── resource-catalog.yaml     # 页面与 API 资源码（access 均为 resource 声明）
├── resources/i18n/*.json     # 服务端文案（资源标签 + 校验/业务错误文案）
├── src/pages/                # Pactor 页面 YAML（feature-first 目录）+ sitemap.yaml
├── src/client/               # 浏览器侧组件、动作、样式与消息（shared/debug）
└── src/server/               # Cordis 插件与 /api/d/** 端点
    ├── component.ts          # Cordis 插件入口：创建 ConsoleRuntime、注册端点
    ├── contributions.ts      # 纯声明贡献：资源码 + 设置定义 + 消息目录
    └── <feature>/
        ├── domain/vo/        # 页面契约 VO
        ├── endpoint/         # 一个 endpoint 文件一个路由 + register-<feature>-endpoints.ts
        └── service/mapper/   # nm-core 领域服务调用与 VO 映射
```

## 页面与数据

- 模块 `basePath` 为 `/console`，页面路径相对模块声明；例如仪表盘 `/console`、供应商 `/console/providers`、路由 `/console/routes`、价格方案 `/console/price-books`、告警中心 `/console/alerts`、成本对账 `/console/cost-reconciliation`。
- 应用级菜单定义在 `apps/console/src/server/yaml/sitemap.yaml`，通过全局 pageId `nexmux.console:<pageId>` 引用模块页面。
- 全部页面声明 `access: { type: resource, resource: ... }`；一级页面首块为 `PageHeader`（详情/表单返回按钮在前），不包含页面级 `Breadcrumb`。
- 页面 `dataSources` 与客户端组件全部调用 `/api/d/**` 真实端点；静态内容仅限协议枚举、内置图标库、路由创建模板与供应商插件目录（`plugins/default-providers`）等预置目录。

## 数据来源

- 供应商/模型/路由/网关/AppKey/价格方案/告警/请求日志/指标聚合：`nm_*` 业务表（MikroORM，经 `@nexmux/nm-core` 服务）。
- 用户/角色/会话/审计/导航/设置：Comlino Admin 框架 `adm_*`/`cm_*` 表。
- 插件与供应商模板：Runtime 插件注册表（`plugins/` 与 `nm_plugin_instance`）。
- 调试调用：真实上游 HTTP/SSE（`RuntimeDebugChannel`），流式端点逐块转发上游 SSE。

## 构建与验证

```bash
pnpm --filter @nexmux/nm-console build     # tsc server + pactor module build
pnpm --filter @nexmux/nm-console pack      # 产出 dist/nexmux.console-0.1.0.tgz
pnpm --filter @nexmux/nm-console test      # 端点 + 契约 + 真实服务集成测试
pnpm exec comlino extension validate packages/nm-console
```

扩展生命周期：`validate → pack → install → plan → apply`（不执行 migrate；`apply` 只写 lock，重启生效）。根目录 `pnpm setup` 会自动完成上述步骤并写入 `config/extensions.admin.lock.yaml`。
