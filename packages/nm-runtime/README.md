# @nexmux/nm-runtime（占位）

第一阶段（页面端功能优化 + 全量 mock 数据）仅保留目录与说明，不实现模型网关。

- 不包含 `/v1/**` 路由、调用管线、协议适配、快照、探活、配额/限流或任何 Runtime 代码。
- 不加入 `config/extensions.admin.yaml` 的启用列表，也不进入 `apps/shell` 的组件装配。
- 后续阶段按 `docs/refactor-design.md` 第 11 节单独设计并拆到独立壳进程。
