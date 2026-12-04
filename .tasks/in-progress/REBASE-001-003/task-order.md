# Task Order REBASE-001-003：EAAGP-001/002/003 跨域契约 Rebase（Architect）

- 状态：Architect 设计基线已落盘。**不批准实施。** 不向 Developer 下发功能实施。
- 角色：Architect（Grok）。日期：2026-12-04。
- 分支：`rebase-001-003`。设计核对时的工作区 HEAD：`1824527d3c2dd8077c0dbaef2a2ea0df9790d598`。
- 输入清单：`.tasks/review/dsh-u01-u12-correction-list.md`（来自 `dsh-decision-support` `6f31ed7`，原文未改）。
- 证据：`rebase-evidence.md`（真实基线、逐项处置、契约脚本、依赖图、兼容性、验收证据要求、状态机）。
- 三包注记：各包 `implementation-slices.md` 文末追加节，以及 `task-order.md`、相关契约页的追加节。2026-11-17 FROZEN 原文与既有 rebase 节不改写。

## 范围

把 001/002/003 的设计与当前代码、003 契约对齐，形成可在 Human 确认后下发的统一设计基线。本单只做文档与静态核对。

## 明确不做

- 不新增、不执行数据库迁移。
- 不修改 `action-registry.json`、运行时快照、生产权限策略或 PEP 开关。
- 不发布 RolePackage，不扩大 Grant。
- 不把 DRAFT 升为 FROZEN，不代 Human 裁定 A-4。
- 不把 REBASED 写成 IMPLEMENTED、VERIFIED 或 ACCEPTED。

## 状态机

U/C/A 项只允许：`OPEN → REBASED → IMPLEMENTED → VERIFIED → ACCEPTED`。

本单把已给出处置的项停在 **REBASED**。A-4 保持 **OPEN**。U-11 的 RUN 产物卡与 U-12 的注册表写入卡保持 **OPEN**，不计入三包 rebase 的实施完成度。自动化测试通过不等于 Human 验收。

## 退出

QA 独立复验本注记与证据。Human 确认后才可另开实施 Task Order。
