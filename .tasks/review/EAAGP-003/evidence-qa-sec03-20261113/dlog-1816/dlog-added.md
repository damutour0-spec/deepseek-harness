
## Manager 裁定补记 2026-11-13 18:12–18:16（含对上一节标题的更正）

- 标题更正：上一节「Manager 裁定补记 2026-11-13 17:32–18:03」实际收录到了 18:11 那条 SEC/GW 裁定，时间范围应为 17:32–18:11。原文不改，以本条为准。
- GW 18:12 报告的裁定：
  - (i) 限流计数键从不清理，可导致内存无界增长。一期修复，授权改 gateway.ts：给计数键设上限并按窗口过期清理，超过上限时 fail-closed 拒绝并写审计。
  - (ii) CrudPage/api.ts 不改，web-legacy 规则列表加载出错不显示 code，登记为已知限制。
  - (iii) 平台管理员选择任意租户，一期不做，不新增后端接口。
  - (iv) web-legacy 不新建前端测试框架，以 tsc 加 vite build 通过为准。
- 18:14 SEC-05 §13：
  - §13.2 指的是 GW D-15 测试方案的 S6（:182，GW_EGRESS_* 纳入原因码统一），不是 S4。
  - (b) 目前是「有条件接受、条件未满足」。
  - 已给 GW 开卡 TC-GW-02-LOG，要求 gw-egress-proxy.mjs 所有允许、拒绝和失败分支都写 JSON 日志行，包括现在不写日志的 :110/:134/:145/:169；每行都带 ts、kind、host、port、allowed、code、tenant、principal、requestId；网关不可用时，requestId 由代理本地生成；每个分支都要有测试。
  - GW 等 P1-02 和 GW-02 的 QA 复验结束后，把这项和方案 C、限流计数键清理、gateway.ts 第 73/91 行注释放在同一轮做。
  - 这一轮 QA 通过后，(b) 的条件才算满足。
- 18:16 TC-AUTO-02（QA PASS 后的建议处理）：
  - outbox 或审计不可用时，保留 500 TOOL_STATE_AUDIT_FAILED，fail-closed 并回滚，不改为 409 加尽力审计。
  - 错误码登记进 AUTO README 节。错误体统一用 {error:{code,message,requestId}}，和 GW 拒绝路径一致。
  - update 命中 0 行时，先重新读取再判定，方式同 sync（状态相同返回 NO_CHANGE，推进得更远才算回退），并补单测。
  - 改完重新送 QA。提交时不带 migrations.mjs 里 skill-manifest 那一行。
- 18:13 li 指示：所有 bot 输出一律用中文，已通知 9 个模块。
