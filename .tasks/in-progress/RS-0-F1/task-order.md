# RS-0-F1 ontology 冻结路由收紧

- 角色：Full-stack Developer。
- 基线：`feat/eaagp001-ontology-skill` @ `d3511eb1a409d45580e945861179bcfffc39f84b`。
- 分支：`damutour0-spec/rs-0-f1-ontology-route`。
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/34 ，目标 `feat/eaagp001-ontology-skill`。
- 状态：IMPLEMENTED。不是 VERIFIED，不是 ACCEPTED。测试通过不是 Human 验收。
- 口径：PR #33 资产侧 C-1 / C-2。本卡只补 `POST /api/v1/assets/:assetId/ontology-versions`。

## 范围

`freezeOntologyVersion` 新写入拒绝非 semver（400 `VERSION_NOT_SEMVER`）和 `av_` 前缀唯一 id（400 `LEGACY_VERSION_ID`）。存量 `av_` 与非 semver 行保持可读，不改写。不改其他路由，不改 FROZEN 原文，不新建幂等表，不改 action-registry 与 PEP 开关。

## 验收命令

见 `fix-evidence.md`。
