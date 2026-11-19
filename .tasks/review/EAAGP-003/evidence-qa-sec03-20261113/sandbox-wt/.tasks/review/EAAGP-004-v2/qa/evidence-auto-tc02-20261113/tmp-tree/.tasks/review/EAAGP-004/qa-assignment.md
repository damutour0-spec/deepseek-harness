# EAAGP-004 独立 QA 评审分工卡

- 状态：PREPARED（Manager 设计评审已 PASS P1=0 P2=0；待 Human 授权启动 + W00 跨域门禁退出）
- 评审对象：EAAGP-004 Enterprise Agent Marketplace 详细设计（REQ-MKT-001～010）
- 设计主责：Architect Agent D
- Manager 设计评审：PASS P1=0 P2=0（commit `c1dec2a`）
- 独立评审人：QA Agent（待 Human 指定）
- 前置条件：W00 跨域 C-01/C-02/C-04/C-05/C-06 关闭、H-SEC-02 四项参数补齐、Human 授权启动

## 1. 评审性质

独立 QA 是对设计包的独立复核，不依赖 Architect D 或 Manager 的自证。QA 必须独立复跑、独立判读，并出 `qa-review-report.md`。

## 2. 独立核验范围

1. 复跑 `python .tasks/review/EAAGP-004/validation/run_validation.py`（DESIGN-E0），确认 Schema 4/4、场景 18/18 PASS 且断言非常量。
2. 复跑 `python .tasks/review/EAAGP-004/manager-design-acceptance-check.py`，确认 P1=0、P2=0。
3. 复跑 `python .tasks/review/check-design-document-links.py`，确认链接无失效。
4. 逐条反查 REQ-MKT-001～010 的覆盖、验收场景与证据级别（E0）。
5. 独立判断：数据契约与 SEC/RBR/AST 一致；状态机/时序/实施切片/UI 预览达到可实施深度；`mkt.package.*` 未单方改义；digest 有效、跨对象状态一致。

## 3. 验收输出

- `qa-review-report.md`：实际执行命令、退出码、结构化结果、缺陷/未覆盖项、证据级别、独立结论。
- 结论只能为 `QA_PASS` / `QA_CHANGES_REQUIRED` / `BLOCKED`，不得自行标记 ACCEPTED。

## 4. 阻塞项（QA 最终 PASS 前必须关闭）

- W00 跨域：C-01/C-02/C-04/C-05/C-06。
- H-SEC-02 四项参数（Human 补填）。
- Human 授权启动独立 QA。

## 5. 证据边界

本轮为设计评审，生产源码/API/DB/Migration/浏览器/真实节点/企业外部系统/企业 CA 等仍为 NOT RUN；QA 不冒充生产验收。
