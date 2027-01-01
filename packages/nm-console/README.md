# @nexmux/nm-console

第一阶段（页面端优先 + 全量 mock）唯一业务扩展包：同时是 Comlino fullstack 扩展（`nexmux.console`）与 Pactor 模块（`basePath: /console`）。

## 包内结构

```text
packages/nm-console/
├── extension.yaml            # 扩展身份、admin target、后端入口与前端模块声明
├── pactor.module.json        # Pactor 模块契约（id / basePath / yamlRoot / clientEntry）
├── resource-catalog.yaml     # 第一阶段资源码占位（页面 access 与端点为 public/mock）
├── resources/i18n/*.json     # 服务端文案（资源标签 + mock 错误文案）
├── src/pages/                # 35 个 Pactor 页面 YAML + sitemap.yaml（feature-first 目录）
├── src/client/               # 浏览器侧组件、动作、样式与消息（shared/debug）
└── src/server/               # Cordis mock 插件与 /api/d/** mock 端点
    ├── component.ts          # Cordis 插件入口：创建 mock store、注册端点、卸载清理
    ├── contributions.ts      # 纯声明贡献：资源码 + 消息目录
    ├── mock/                 # 内存 MockStore、fixtures、feature 领域操作（无持久化）
    └── <feature>/
        ├── domain/{request,vo}/
        ├── endpoint/         # 一个 endpoint 文件一个路由 + register-<feature>-endpoints.ts
        └── mapper/           # 存储记录 → 页面契约 VO 映射/统计
```

第一阶段明确不包含：数据库配置/连接、`migrations/`、实体、仓储、`service/` 层、真实 IAM/登录鉴权、Runtime `/v1/**` 网关实现。

## 页面与路由

- 模块 `basePath` 为 `/console`，页面路径相对模块声明；例如仪表盘 `/console`、供应商 `/console/providers`、路由 `/console/routes`。
- 应用级菜单只定义在 `apps/console/src/server/yaml/sitemap.yaml`，通过全局 pageId `nexmux.console:<pageId>` 引用模块页面。
- 全部页面声明 `access: { type: public }`；一级页面首块为 `PageHeader`（详情/表单返回按钮在前），不包含页面级 `Breadcrumb`。
- 页面 `dataSources` 全部为 `type: http`，URL 指向 `/api/d/**` mock 端点；客户端构建时自动为模块内导航加上 `/console` 前缀。

## Mock 数据范围

- 内存 `MockStore` 由固定种子 fixture 初始化；ID 与时间来自确定性序列，进程重启或 `reset()` 恢复初始数据。
- 覆盖 provider / model / route / access（clients + client-templates）/ ops（call logs + costs）/ stats / audit / settings / debug。写操作模拟创建、更新、启停、发布、回滚、删除、AppKey 轮换、路由授权、配额与限流策略、设置保存。
- 调试台提供 `POST /api/d/debug/model-invoke`、`POST /api/d/debug/client-invoke` 与对应 `/stream` SSE 端点（delta + `debug-meta` + `[DONE]`），调用会追加 mock 调用日志。
- mock 端点统一通过 `ApiRegistry` 注册并返回 Comlino `Result` 信封；`provider-connection-test` 按旧页面契约返回 native JSON。错误分支覆盖 400/403/404/409/422。

## 后续真实后端替换点

1. 用真实 Console 端点替换 `src/server/<feature>/endpoint/*` 的实现，保留 `register-*` 与路径契约测试作为回归基线。
2. 将 `src/server/mock/` 的领域操作迁移为 `nm-core` 的实体/仓储/服务与三方言迁移；`nm-core` 当前仅占位。
3. 启用 `apps/console` 的 Admin/IAM 安全预设后，把页面与端点 `access` 从 `public` 收敛为资源码（见 `resource-catalog.yaml`）。
4. Runtime `/v1/**` 与真实调试穿透由后续 `nm-runtime` 实现替换调试台 mock 响应。

## 构建与验证

```bash
pnpm --filter @nexmux/nm-console build     # tsc server + pactor module build
pnpm --filter @nexmux/nm-console pack      # 产出 dist/nexmux.console-0.1.0.tgz
pnpm --filter @nexmux/nm-console test      # mock 端点 + 契约测试
pnpm exec comlino extension validate packages/nm-console
```

扩展生命周期：`validate → pack → install → plan → apply`（不执行 migrate；`apply` 只写 lock，重启生效）。根目录 `pnpm setup` 会自动完成上述步骤并写入 `config/extensions.admin.lock.yaml`。
