# 第一批设计契约验证工具

本目录是 EAAGP-001～003 的 **DESIGN-E0** 可执行验证工具，不是生产服务测试套件，也不是独立 QA 报告。

## 运行

在仓库根目录执行：

```bash
# 三个领域全部验证
python .tasks/review/validation/run_validation.py --domain all

# 单独验证
python .tasks/review/validation/run_validation.py --domain EAAGP-001
python .tasks/review/validation/run_validation.py --domain EAAGP-002
python .tasks/review/validation/run_validation.py --domain EAAGP-003
```

只使用 Python 标准库，不连接数据库、网络、浏览器或外部系统。任一 Schema 检查或场景断言失败，命令退出码为 1。

## 验证内容

- `run_validation.py`：本地 JSON Schema 子集校验、缺必填字段／未知字段反例、示例 digest 和跨对象语义检查、报告生成。
- `ast_scenarios.py`：8 个数字资产核心场景。
- `rbr_scenarios.py`：9 个岗位构建发布核心场景。
- `sec_scenarios.py`：9 个权限、审批、离线和审计核心场景。
- `common.py`：确定性 canonical JSON、SHA-256 和断言辅助。
- `results/EAAGP-*.json`：每次实际运行生成的结构化结果，含命令、时间、Python 版本、脚本 SHA-256、逐项输出和 NOT RUN 边界。

各任务的 `scenario-validation-report.md` 由脚本生成，不应手工伪写。修改场景或数据后必须重跑并保留失败事实。

## 当前结果

| 任务 | 数据检查 | 核心场景 | 结果 |
|---|---:|---:|---|
| EAAGP-001 | 4/4 | 8/8 | DESIGN-E0 PASS |
| EAAGP-002 | 4/4 | 9/9 | DESIGN-E0 PASS |
| EAAGP-003 | 4/4 | 9/9 | DESIGN-E0 PASS |

## 不能外推的结论

这些结果不证明现有代码已经实现目标设计，不证明 PostgreSQL 约束与真实并发、Migration、Fastify API、浏览器、多节点、真实 Connector、企业微信、企业 CA、外部业务或 SOC／WORM 通过。上述事项和独立 QA／Human 验收仍为 `NOT RUN`，任务保持 `REVIEW`。
