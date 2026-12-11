# RS-0 契约先行

- 角色：Full-stack Developer。
- 基线：`feat/eaagp001-ontology-skill` @ `87d6fe7436d7a22f946e13afa0ec20394ceb92d1`。
- 分支：`damutour0-spec/rs-0-contract`。
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/33 。
- 状态：IMPLEMENTED。不是 VERIFIED，不是 ACCEPTED。测试通过不是 Human 验收。
- 依赖：U-12 已在基线上。不依赖 B-1，不依赖 RS-1。

## 范围

C-1 至 C-7，以及 A-2 的子集校验。不改 `action-registry.json`，不改 PEP enforce，不改写 2026-11-17 FROZEN 原文，不跑生产，不实施 A-3/A-4，不注册 `run.artifact.read`，不新建表。

## 验收命令

见 `fix-evidence.md`。
