# Nexmux Phase 3 Load & Fault Drill Report (2027-01-02)

- 脚本：`scripts/load-test.mjs`（`pnpm load:test`，可 `--out <file>` 输出 JSON）
- 环境：本机 Node.js 进程内运行已构建的 `@nexmux/nm-runtime`/`@nexmux/nm-core`（Mock Upstream Transport，无真实网络/数据库 IO；用于回归网关热路径开销、流式/队列/熔断/降级行为基线）
- 原始结果：`docs/reports/phase3-load-test.json`
- 结果汇总：**8/8 PASS**（全部场景 `allPassed=true`）

| 场景 | 结果 | 关键指标 | 基线 |
| --- | --- | --- | --- |
| `concurrent_json` | PASS | 200 请求 / 并发 20 / 23 ms / ~8682 rps；p50 1.39 ms，p95 9.96 ms，p99 10.01 ms | 200 并发请求 100% 成功，p95 < 2000 ms |
| `sse_streams` | PASS | 40 并发 SSE 流 / 6 ms；p95 5.61 ms | 40 并发 SSE 全部收到内容/usage/`[DONE]` |
| `long_stream` | PASS | 500 chunk SSE + usage + `[DONE]`（503 frames）4 ms | 500 chunk 长流完整结束无挂起 |
| `failover_fault_injection` | PASS | 60 请求（50% 主上游 503 注入）/ 90 次上游调用 / 30 次 failover，100% 成功 | 上游故障自动切换备用成员 |
| `queue_full` | PASS | 并发 1 / maxQueue 1 下第 3 个请求 429 `NMX_QUEUE_FULL` | 队列满快速拒绝且可取消在途请求 |
| `snapshot_refresh_failure` | PASS | 刷新失败保留 `load-A`，failures=1；恢复后切换到 `load-B` | 刷新失败保旧快照并可恢复 |
| `observer_queue_overflow` | PASS | 容量 2 队列投递 10 条丢弃 7 条，`observer_dropped_total` 递增，`drain=true` | 有界队列丢弃可计数、优雅排空 |
| `db_down_degradation` | PASS | DB store 抛错后降级进程内限流/配额：第 1 请求放行、第 2 请求拒绝，配额累计后拒绝，`degraded=true`，store_errors 指标递增 | 共享计数后端故障自动降级且仍执行限制 |

> 说明：本报告为进程内基线与故障演练结果，不代表真实 MySQL/PostgreSQL 或多节点网络压测；生产容量需结合部署硬件和真实上游/DB 复测（3D-2 live 方言测试见独立记录）。
