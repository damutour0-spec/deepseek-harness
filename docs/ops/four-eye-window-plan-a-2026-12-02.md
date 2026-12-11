# 四眼真实验收窗口计划（方案 A）

- 决策：Human 2026-12-01 选 **A** —— 等遗留审批过期后开窗。
- 账号：Human 2026-12-02 改派第三审批人 `00001481`（旧）→ `10043051`（郑茂）；DB/上游证据见
  [`four-eye-account-10043051.md`](./four-eye-account-10043051.md)。
- 窗口时间：**2026-12-02 09:50 CST 之后**（遗留 `apr.mx41brqz.6d4616746a5343db` 于 **09:45:20 CST** 过期）。
- 执行人：Manager（lead）开/关窗与证据；三名真人各自 SSO 操作；QA 复核。
- 边界：仅 tenant-a 验收；不生产准入；不改 D1-3 gate/enforce。

## 前置（窗口前）
1. 只读确认遗留审批已过期（09:50:19 CST 实测：`expires_at=01:45:20Z` 已过，超期 4m58s；**DB `status` 仍为 PENDING**（未跑 sweep），但 `status=PENDING` 列表只返回未超期行、`decide` 返回 `409 APPROVAL_EXPIRED`；不要再对它投票）。
2. 三人企业微信客户端登录，核对 `/auth/me`：
   - `00002018` 刘国良：admin + mkt-grant-approver
   - `00001509` 黄国庆：admin + mkt-listing-reviewer
   - `10043051` 郑茂：mkt-listing-reviewer + mkt-grant-approver，tenant-a（`00001481` 为旧账号，已停用）
3. Console 新 bundle `69553c19…`；**必须从导航进入** SEC 双票审批/夹具 Listing（深链不可用）。
4. `.env.prod` 基线 sha `044eb636…`（46 行，MARKET_*=0）、healthz=200。

## 执行顺序
1. Manager：备份 `.env.prod` → 开 `MARKET_LISTING_ENABLED=true`/`MARKET_GRANT_ENABLED=true` → 重建 governance → healthz。
2. **Listing 链**：`00002018` 在夹具页创建/提交 → `00001509` + `10043051` 各自在 SEC 审批页投一票 → APPROVED → `00002018` 发布。
3. **Grant 链**：`00001509` 申请（绑定 PUBLISHED Listing）→ `00002018` + `10043051` 各自投一票 → ACTIVE（激活在 UsageGrant 页）。
4. 每步截图/记录 `approvalId`、两票 `approver_id`、`required/approved/distinct`、`payloadHashResult`、错误码（负向不重试）。
5. Manager：关窗（删除 MARKET_*）→ 重建 → healthz → sha 与备份 `cmp` 一致；写口探针 403；清理测试 Listing/Grant/Session（UNLISTED/REVOKED/TERMINATED，审批/审计保留）。

## 证据清单（QA）
- 两人审批决策行（不同 approver_id、同一 approval_id、payloadHash 匹配）
- 申请内容与最终发布/激活内容一致（revision digest/capability digest）
- 审计 `authz_log`/`runtime_audit_event`（mkt.listing.publish/unlist、mkt.grant.*、sec.approval.*）
- 负向：申请人自批 403 SOD、同人第二票 409、nonce 复用拒绝
- 关窗 sha `044eb636…`、容器 env UNSET、写口 403、计数 `PUBLISHED=0/ACTIVE=0`

## 回滚
- 恢复 `.env.prod` 备份 → 重建 governance → healthz 200
- 测试对象清理；审批/审计不删除
- 若 Console 异常：恢复 `/opt/eaagp/evidence/b-full-console-20261201T033007Z/console-dist-before.tar.gz`

## NOT RUN（窗口前）
三人实际 SSO、真实两票、Listing/Grant 写、窗口开关均未执行。
