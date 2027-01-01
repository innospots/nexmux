# @nexmux/nm-runtime

Nexmux 数据面运行时包。当前已完成策略引擎（第二阶段 2B），后续阶段落地 `/v1/**` 网关、协议适配、遥测与定时任务。

## 已实现（阶段 2B）

- `src/policy/circuit-breaker.ts`：Cockatiel 熔断器管理（按 target 缓存、滑动窗口最小样本/失败率、指数退避半开探活、状态/指标回调）。
- `src/policy/rate-limit.ts`：`rate-limiter-flexible` 进程内限流（RPM/TPM、多规则取最严、scope 维度隔离、`Retry-After` 依据）。
- `src/policy/quota.ts`：TOTAL/PERIOD 配额、HARD 拒绝 / SOFT 告警、Decimal.js 计算、周期窗口隔离。
- `src/policy/concurrency-queue.ts`：P-Queue 分组并发队列（最大排队长度、等待/执行超时、取消、排队指标）。
- `src/policy/retry.ts` / `timeout.ts`：Cockatiel 重试（错误分类 + 指数退避）与超时/取消。
- `src/policy/types.ts`：统一 `PolicyError` 错误码与可观测指标接口（默认内存实现）。

## 校验

```bash
pnpm --filter @nexmux/nm-runtime typecheck
pnpm --filter @nexmux/nm-runtime test
```
