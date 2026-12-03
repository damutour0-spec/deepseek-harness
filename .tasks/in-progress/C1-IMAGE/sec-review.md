# C1-IMAGE 部署包 SEC 复核意见（Grok SEC，两轮，2026-12-03）

## 第一轮（v1）：CONDITIONAL
无 P0/P1 代码安全缺陷。R4 回滚链成立、fail-closed 保持、无 break-glass 引入、迁移预期 applied=0 skipped=70。但 v1 通过标准按 2026-12-02 旧基线（69 迁移/tenant_config 0 行/镜像 1e01f243），照原文会把正确部署误判失败走 R4。要求按 5 条件修订：2026-12-03 基线、build 前 tag 核对+禁 prune+up --no-deps --no-build+up 前一次性容器检查、非零即停+归档 sha 精确+禁本地镜像灌入、变更单字段、窗口当场重跑 §9；附 Human 书面接受残余清单（§7）。

## 第二轮（v2，a1d85f6）：CONDITIONAL（仅剩签核文字 2 条）
5 条件全部落实、旧数字已清除且禁止按旧数字补迁移/清表、§7 残余照录。剩余两条在 Human 签核文字中补上即视为条件关闭，无需再改包：
1. **双人规则**：见证人必须是操作人以外的另一个人（独立核对 §3/§4.1 输出，不代替操作人执行 §2）。v2 §0.1"操作和见证是同一 worker"不作为生产双人规则。
2. **R4 源目录恢复**：R4 换回 48684e18… 后立刻把 governance.bak-c1-image-$STAMP 移回 /opt/eaagp/governance；源目录恢复前禁止 docker compose build 及任何不带 --no-build 的 up（否则新源会被再构建装回）。

非阻断操作脚注：tar 自身非零时 set -e 会停但不会自动移回 .bak（此时尚未打 tag/build/up，在跑容器仍是旧镜像，.bak 仍在）。

本意见仅针对授权 A（换镜像），不授权也不签核授权 B（RUNTIME_IDENTITY_MODE=enforce）。
