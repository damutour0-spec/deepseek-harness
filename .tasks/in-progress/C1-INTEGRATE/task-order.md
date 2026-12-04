# Task Order C1-INTEGRATE：候选代码（G1-B/G1-OL）合入主线

- 编号：C1-INTEGRATE
- 角色：集成开发（Grok）
- 基线：`feat/eaagp001-ontology-skill` @ `d43bb12dbf24ee8a36b6379503430387dd6593b6`
- 候选：`feat/c1-clean-candidate` / tag `c1-56a231b` @ `56a231b2433bf97aed28130d4c292811149a3532`（`92f05d7` + G1-B/G1-OL，不含 D1-3-OBS）
- 目标分支：`feat/c1-integrate`，PR 基线 `feat/eaagp001-ontology-skill`
- 范围：把候选线合入主线。保留主线已有的 D1-3-OBS、lease 绑定、U-11/U-12 与 CI 修复。G1-B/G1-OL 与主线 runtime-identity 两套能力都要在。
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/23
- 状态：IMPLEMENTED。回归已在 Node 24 Linux 容器跑完。待 Kimi QA 交叉验收与 Human 接受。测试通过不等于接受。
