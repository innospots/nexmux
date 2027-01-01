# @nexmux/nm-core

Nexmux 领域核心包（第二阶段）：15 张业务表实体、三方言迁移、仓储与领域服务，无 HTTP/UI 依赖。

## 结构

- `src/<feature>/domain/entity/*`：MikroORM 实体（`BaseEntity`/`AuditableEntity`，命名主键、3 位 `idPrefix`）。
- `src/<feature>/domain/model/*`：不可变领域模型与纯函数映射。
- `src/<feature>/repository/*`：基于 `DatabaseService.globalRepository` 的全局表仓储。
- `src/<feature>/service/*`：按能力拆分的领域服务（Provider Query/Lifecycle/Model/Credential、Pricing、Route、Client/AppKey/Template、ModelCatalog、ConfigSnapshot）。
- `src/shared/domain/status/nexmux.status.ts`：`defineCodes` 业务状态码。
- `src/shared/security/*`：凭证 AES-256-GCM 加密、AppKey Secret HMAC 哈希。
- `migrations/{sqlite,mysql,postgresql}/20270101_01_init_nm_schema.sql`：三方言初始迁移，逻辑 id 一致。

## 约束

- 全部表为平台全局表，不声明 tenant/workspace/project 字段；仓储使用 `globalRepository` 并显式过滤。
- 字符串列长度只取 2 的幂（`FIELD_LENGTH`）；时间/布尔/JSON/数值按方言映射。
- 不在此包定义 HTTP 请求/VO/端点，不依赖 `nm-console`/`nm-runtime`/Fastify/Pactor。

## 校验

```bash
pnpm --filter @nexmux/nm-core typecheck
pnpm --filter @nexmux/nm-core test
```
