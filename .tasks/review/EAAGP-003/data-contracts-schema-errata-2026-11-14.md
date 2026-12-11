# EAAGP-003 `data-contracts.schema.json` 勘误说明（2026-11-14）

- 来源：TC-P1-IMPL-ARC-02（Manager 2026-11-14 10:26 下发）；架构评审依据 `/workspace/impl-sec01/arc-review-sec01.md`（box，sha256 `73e72f786d232bb2047d227519748964d1bc6a58b44d1d2b36b5bab09c5811d8`）。
- 决定来源：**li 2026-11-14 10:25 定（经 Manager 转达）**——评审 Q-08 第 7、8 条选方案 B：payload 结构以 contract-rework 和两份 MKT 契约为准；003 schema 里的旧 `approvalPayload*` 定义标为「已被取代」；`approvalRequest.status` 按数据库 / API 口径补说明。
- 对象文件：`.tasks/review/EAAGP-003/data-contracts.schema.json`（写本说明时 sha256 `6af27983bb1259b108a412e045622d82f67c088f41dda5a0c5d587962d14686d`，24021 B，431 行）。JSON 不能加注释，**本说明不修改该 JSON 的任何字节**；以下行号按上述版本。
- 本说明只做「已被取代」登记，不构成 ACCEPTED/FROZEN，不代替任何 li 勾选。

## 1. 已被取代的定义

| # | JSON Pointer | 行号 | 原 schemaVersion | 状态 | 取代来源 |
|---|---|---|---|---|---|
| 1 | `/$defs/approvalPayloadMarketListingReview` | :150-165（schemaVersion 在 :155） | `approval-payload-listing-review-v1` | **已被取代** | `.tasks/review/EAAGP-004-v2/architect/contract-rework/sec-approval-api-contract.md:118-150`（§4.1，`eaagp.listing-review-proposal/v1`） |
| 2 | `/$defs/approvalPayloadMarketAgentGrant` | :166-185（schemaVersion 在 :171，required 在 :169） | `approval-payload-agent-grant-v1` | **已被取代** | `.tasks/review/EAAGP-004-v2/architect/usage-grant-contract.md:189-198`（§5.1，`eaagp.grant-proposal/v1`）及 `contract-rework/sec-approval-api-contract.md:152-169`（§4.2）；两份文件的评估字段差异按两者末尾勘误注统一 |
| 3 | `/$defs/approvalPayloadMarketAutomationSubscribe` | :186-206（schemaVersion 在 :191） | `approval-payload-automation-subscribe-v1` | **已被取代** | `.tasks/review/EAAGP-004-v2/architect/automation-subscription-contract.md:261-272`（§5，`eaagp.subscription-proposal/v1.1`）；`contract-rework/sec-approval-api-contract.md:171-184`（§4.3）字段表为旧摘要，版本号以 v1.1 为准（架构评审 Q-08 第 2 条） |

- 上述三个定义在本 schema 内没有被任何 `$ref` 引用（box 上 grep 只有定义行本身）。标为取代后，不影响顶层 `properties` 与 `required`。
- 新的审批 payload 一律按取代来源校验，`additionalProperties:false` 的旧字段集不再作为实现依据。

## 2. `approvalRequest.status` 的口径说明

| JSON Pointer | 行号 | 原取值 |
|---|---|---|
| `/$defs/approvalRequest/properties/status` | :140 | `PENDING / APPROVED / CONSUMED / REJECTED / EXPIRED / REVOKED / STALE / SUPERSEDED` |

- `approvals` 表与 `/api/v1/approvals/*` 的审批状态，以数据库 / API 口径为准：`PENDING / APPROVED / REJECTED / EXPIRED / INVALIDATED / WITHDRAWN`；另有仅供迁移规范化使用的 `UNKNOWN`。
  - 依据：`.tasks/review/EAAGP-004-v2/architect/contract-rework/approvals-schema-migration.md:19`、:121、:225；`contract-rework/sec-approval-api-contract.md:64-73`（§3.1）。
- 审批通过后的跨模块生效状态，不放在 `status` 里，而是用 `activationState`：`N/A / ACTIVATION_PENDING / ACTIVE / ACTIVATION_FAILED / RECEIPT_LOST / PARAM_CHANGED`（`approvals-schema-migration.md:227`；`sec-approval-api-contract.md:75-92`）。
- 旧取值对照（推断，仅帮助阅读，不是新口径）：
  - `STALE`、`SUPERSEDED` 的语义大致落在 `INVALIDATED`；
  - `CONSUMED` 的语义由 `APPROVED` 加 `activationState` 表达；
  - `REVOKED` 属于业务对象（Grant / 订阅）的撤销，不是审批状态。
- `approvalRequest` 的其他字段，以及 kind 枚举（:126），本说明**不**标取代。kind 名仍以 :126 与 `.tasks/review/EAAGP-003/action-registry.json:201-208` 为准；`market-grant-bulk-revoke` 不在 :126 中，它在一期为 `PROPOSED_NOT_REGISTERED`。

## 3. 未做

- 未修改 `data-contracts.schema.json` 及其示例文件，未运行 DESIGN-E0 校验（JSON 字节未变，校验输入不变）。
- 未提交，未做任何 git 写操作。
