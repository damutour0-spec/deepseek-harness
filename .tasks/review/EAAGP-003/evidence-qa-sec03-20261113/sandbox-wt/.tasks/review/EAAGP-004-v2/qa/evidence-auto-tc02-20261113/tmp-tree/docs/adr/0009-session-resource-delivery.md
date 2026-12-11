# 0009. 会话资源交付（ReleaseManifest + SessionManifest + Lease）（平台 ADR-11）

- 状态：accepted
- 日期：2026-11-11
- Human 批准：2026-11-11

## 背景

DD-29 要求两级 Manifest；DD-28 要求 Ready 证据；DD-24 固定版本。现状只有 Release 级 Ed25519 签名与动作级 HMAC `policy_lease`，无类型化交付/装载/证据链。

## 决策

1. `eaagp.release-manifest/v1`：发布时不可变、签名、类型化 entries（ROLE/SKILL/TOOL/KB/POLICY/MODEL/MEMORY/RUNTIME）、delivery 通道、mandatory、无 secret、内容寻址 digest。
2. `eaagp.session-manifest/v1`：每会话裁剪、签名、Lease/nonce/TTL、mandatory/optional 标记、引用 ReleaseManifest digest、授权约束。
3. Ready 证据 schema：digest/connector/PEP/版本/runtime config 回执；EAAGP 校验后才激活 Lease。
4. 失败 fail-closed：强制项缺失不 Ready；可选降级需显式记录；禁止部分启动后补装。

## 备选方案

- A) 仅 Release 级签名 + 无 SessionManifest：无法表达按会话裁剪，被否。
- B) 整包 ZIP 下发：无法按类型交付、不利于内容寻址，被否。

## 后果

- 正面：版本固定、按类型交付、可审计、可验签。
- 负面：新增 Manifest/Lease/证据链；需签名密钥体系（OQ-42）与装载超时策略（OQ-43）。
