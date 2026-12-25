# C1-ENFORCE 证据模板（两本账）

- 状态：**空白 / NOT RUN**。本文件不代替窗口当天的见证人记录，也没有创建 `/opt/eaagp/evidence/` 下的目录。
- 日期：2026-12-05
- 配套：[`enforce-window-package.md`](enforce-window-package.md) §4、§4.1、§5、§5.4、§7.2；Kimi QA [`qa-prerequisites-review.md`](qa-prerequisites-review.md)（`07f9d02`）
- 生产命令：未执行。

两本账分开。PV 只证明这次生产窗口。LAB 只证明代码回归。禁止把两边的通过数加成「12/12」。

---

## 0. 分账规则

| 账 | 归档编号 | 谁记录 | 谁复核 |
|---|---|---|---|
| PV（生产窗口验证） | 窗口 ID `C1-ENFORCE-<UTC>` | 见证人 Kimi worker | 操作人以外的 QA。操作人不自签 |
| LAB（安全回归） | 演练或测试运行编号 | LAB 执行记录 | 独立 QA。PR #3 的引用是 `8530c39` |

合取结论（窗口结束后才填）：PV 项全绿，并且 LAB 回归全绿（写出编号）。QMS 半项仍是 OPEN 时，不得写 AC7 已通过。

resolve 缺口不进通过数。它在 PV 签署残余里写「书面接受（PV 签署项）」。B5/B11 只留在 LAB 备查。

---

## 1. PV 账

窗口 ID：

`printenv` 精确 enforce 且 `HEALTHZ_OK=3` 的时刻（UTC）：

| ID | 证据号 | 原始结果 | 判定 |
|---|---|---|---|
| C1-AC7-01 | | | NOT RUN |
| C1-AC7-02 | | | NOT RUN |
| C1-AC7-03 | | | NOT RUN |
| C1-AC7-04 | | | NOT RUN |
| C1-AC7-05 | | | NOT RUN |
| C1-AC7-06 | | | NOT RUN |
| C1-AC7-07 心跳 | | | NOT RUN |
| C1-AC7-07 QMS | | | NOT RUN |
| C1-AC7-07 gateway | | | NOT RUN |
| C1-AC7-08 的 B0-1 / B0-2 | | | NOT RUN |
| C1-AC7-10 生产 DENY 计数 | | | NOT RUN |
| C1-AC7-11 | | | NOT RUN |
| C1-AC7-12 | | | NOT RUN |
| resolve 缺口 | | 书面接受（PV 签署项） | NOT RUN |

### 1.1 AC7-07 观察或顺延

只认上一节那个时刻之后的新 PERMIT。心跳默认周期 15 秒。生效后 2 分钟仍没有心跳 PERMIT，走 R1，不记成顺延。

| 项 | 填写 |
|---|---|
| 时刻之后的节点心跳 PERMIT | |
| 时刻之后的实例心跳 PERMIT | |
| 时刻之后的自然 QMS `tools/call` PERMIT | 没有则写 OPEN，顺延到下一个有自然 QMS 流量的窗口。不得写成 PASS，不得为了取证新造业务调用 |
| 顺延窗口 ID（若 OPEN） | |

### 1.2 AC7-10 的生产半边

| 项 | 填写 |
|---|---|
| 窗口内生产 DENY 计数 | 顺利时应为 0。这半边只记计数 |
| 若计数不是 0 | 抽查自然 DENY 行的 `reason_code`、`requestIdTag`、`shadowFolded=false`，并确认没有 token。大面积非预期 401 仍是 R1 |

DENY 行的形状在 LAB 账 §2.2，不把那些行加进上面的计数。

### 1.3 RestartCount

| 项 | 填写 |
|---|---|
| `RestartCount` | |
| 注明 | 重建得到新容器，这个数开头就是 0。不得引成健康证据。健康证据是连续 3 次 healthz 200，以及窗口内没有重启循环 |

---

## 2. LAB 账

独立复核引用：`8530c39`（`c1-ac8-drill-qa`，Kimi 对 PR #3 的交叉 QA，PASS）。操作人的演练记录不能代替这一条。

PR #3 矩阵从源码跑出，没有在生产镜像的编译 dist 里执行。镜像内有注册表文件靠授权 A 的 `G1B_CODE=yes`。不得写成「生产镜像实测」。

后续复跑编号（若有）：

| ID | 证据号 | 原始结果 | 判定 |
|---|---|---|---|
| C1-AC7-08 mTLS 无 RIT | | 401 `RUNTIME_IDENTITY_REQUIRED` | NOT RUN |
| C1-AC7-08 错误受众 | | 401 `AUDIENCE_MISMATCH` | NOT RUN |
| C1-AC7-08 scope 不足 | | 403 `RUNTIME_IDENTITY_SCOPE_DENIED` | NOT RUN |
| C1-AC7-08 human JWT | | 401 `RUNTIME_LEGACY_JWT_FORBIDDEN`。不用在职审批人会话 | NOT RUN |
| C1-AC7-09 mTLS-only | | 401，记录证书指纹，不写私钥 | NOT RUN |
| B5 / B11（resolve 形状，备查） | | 不计入 AC7 通过数 | NOT RUN |

### 2.1 AC7-10 的 LAB 半边

| 项 | 填写 |
|---|---|
| DENY 行证据号 | |
| `reason_code` 与 HTTP 错误码 | |
| `requestIdTag` | |
| `shadowFolded` | 应为 `false` |
| 无 token / 密钥明文 | |

生产零 DENY 时，这一半加上 PV 的计数 0 才闭环 AC7-10。两边都不单独构成 PASS。

---

## 3. AC8 时限

三截分开写。目标不是完成承诺。超时必须留下，不得改时钟。

| 截 | 内容 | 填写 |
|---|---|---|
| 目标 | ≤15 分钟，从确认触发到 healthz 连续 3 次 200 且 `printenv` 为空 | 目标，不是承诺 |
| LAB 观察值下界 | PR #3：脚本回滚 10.9 秒；含 5 分钟保持观察约 5.2 分钟。引用 `8530c39` / `0806c26` | 已记录的 LAB 值。不得抄进生产栏 |
| 生产观察值 | 触发确认、R1 开始、healthz 恢复、结束后 5 分钟错误率、总耗时 | NOT RUN |

演练没有覆盖、签核时要单独勾上的边界：

| 边界 | 签核时写明 | 勾 |
|---|---|---|
| `docker compose … up -d --no-deps --no-build` 没在演练里执行过 | 演练换的是宿主机进程。`--no-build` 失败是不重建，不是换镜像 | |
| env_file 解析层没演练 | 生产经 compose 解析后再进容器。printenv 的 od 字节是停止点 | |
| 生产启动断言面没在演练路径上跑 | 演练没有 `DEPLOYMENT_ENV=production`。断言不检查 `RUNTIME_IDENTITY_MODE` | |
| 15 分钟时钟没演练 | 生产时钟含人的确认、SSH、compose 重建和 Caddy 预热。10.9 秒只是下界 | |

---

## 4. 合取结论

| 项 | 填写 |
|---|---|
| PV | |
| LAB 编号 | |
| resolve | 书面接受（PV 签署项） / 未签署 |
| AC7-07 QMS | PASS / OPEN |
| 总判 | 只在 PV 全绿且 LAB 全绿时填写。禁止写「12/12」 |
