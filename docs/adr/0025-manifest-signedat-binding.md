# 0025. Manifest v2 签名绑定 signedAt

- 状态：proposed（实验室实现，随 PR #79 评审；合并需 Owner 批准；2026-12-30 M4-16 定稿/冻结提案与 ACX-XREG-01/02 影响分析见 `docs/ops/m4-joint-gate-7-offline-20261230/M4-16-gapa-r4-01-adr0025-finalization-proposal.md`，维持 `proposed` 待 Owner 书面冻结，Worker 不代签）
- 日期：2026-12-12
- 决策者：本 PR 提交评审。Worker 不代签。不是 M4 通过，不是生产准入
- 依据：`GAPA-R4-01` 字段清单 §11 P1（`signedAt` 完整性）；
  `.tasks/in-progress/R4-01-SIGNEDAT/signedat-integrity-plan.md`
- 关联契约：[resource-manifest-contract.md](../../.tasks/review/EAAGP-004-v2/architect/resource-manifest-contract.md) §2.2
  （域分隔签名输入）。本 ADR 是该节对 v2 的勘误，不改写契约正文

## 背景

契约 §2.2 的签名输入是 `EAAGP/<schemaVersion>/<purpose>\n<contentDigest>`。
`contentDigest` 覆盖 body，并排除 `contentDigest` 与 `signature`。
信封字段 `signedAt` 不在这段输入里，替换它不会使 Ed25519 验签失败。

`createdAt` 在 body 内，已经由 `contentDigest` 覆盖。本决策只绑定信封
`signature.signedAt`。`session-lease`、`ready-evidence`、`tool-grant` 仍用旧输入。

## 决策

1. **新签发使用新 schema，旧 schema 的签名字节不变。**

   | 对象 | schema | 签名输入 |
   |---|---|---|
   | 已存 ReleaseManifest | `eaagp.release-manifest/v1` | `EAAGP/<schema>/<purpose>\n<contentDigest>` |
   | 新签发 ReleaseManifest | `eaagp.release-manifest/v2` | 上一行再加 `\n<signedAt>` |
   | 已存 SessionManifest | `eaagp.session-manifest/v1` | 同 v1 |
   | 新签发 SessionManifest | `eaagp.session-manifest/v2` | 同 v2 |

2. **`signedAt` 是 `Date.toISOString()` 的原文字符。** 正则是
   `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$`。
   验签不把 `2026-12-12T00:00:00Z` 规范成 `2026-12-12T00:00:00.000Z`。

3. **版本门在 body 的 `schemaVersion`。** 该字段已进入 `contentDigest`。
   验签只按 body 上的版本选择输入。v2 不得在验签失败后退回 v1 输入。

4. **错误码。**

   | 情况 | 结果 |
   |---|---|
   | v2 的 `signedAt` 缺失，或不是上一节的原文 | `422 SIG_SIGNED_AT_INVALID`。`signatureMaterial`、`manifestSignatureInput`、节点 `signatureInput` 在进入 `edVerify` 之前失败 |
   | v2 的 `signedAt` 格式合法但字符被替换 | 签名无效（`edVerify` 为 false）。会话装载把这次失败记成 `SM_SIGNATURE_INVALID` |
   | 节点 `verifyEnvelope` 遇到 `SIG_SIGNED_AT_INVALID` | 捕获后返回 false，装载侧仍是 `SM_SIGNATURE_INVALID` |
   | SessionManifest 的 schema 不是 v1 或 v2 | `MF_UNSUPPORTED_VERSION`，不降级 |
   | 用 v1 的 schema 去验一个 v2 签名 | 失败。没有降级成功路径 |

5. **兼容边界。**

   - 已存 v1 继续按旧字节验签。不重写、不迁移。v1 的 `signedAt` 仍然没有完整性。
   - 新签发的 ReleaseManifest 与 SessionManifest 是 v2。
   - 对一条已存 v1 ReleaseManifest 做语义等价的再次签发时，重建体是 v2，digest 不同，SUPERSEDE 新行，不修改旧行。
   - 在已有 ReleaseManifest 上追加 ONTOLOGY 或 KNOWLEDGE/CONTEXT 后重签时，沿用 base 的 schema。v1 base 仍用 v1 输入。
   - 旧节点把 v2 当未知 schema 拒绝。新节点接受 v1 和 v2。
   - 治理面与节点一起升级。只升级一边时，另一边对 v2 fail-closed，不会把 v2 当 v1 放行。

6. **三处字节必须相同：** `governance/src/delivery/schema.ts` 的 `signatureMaterial`、
   `governance/src/asset-production.ts` 的 `manifestSignatureInput`、
   `node-agent/session-protocol.mjs` 的 `signatureInput`。
   节点只对 `eaagp.session-manifest/v2` 追加时间。

## 备选方案

- **A（否决）把 `signedAt` 放进 `contentDigest`。** 签名时刻会变成内容身份，幂等重签被时钟打穿，历史对象也要重写。
- **B（否决）只用服务器时间或 TSA，不改签名输入。** 钟源证明不了库里的字段没被改过。E-02 外层 `serverTime` 本身不在签名 Manifest 里。
- **C（否决）同一 schema 上同时接受新旧输入。** 替换 `signedAt` 后旧输入仍然验得过。
- **D（采纳）新 schema 版本，v2 输入追加 canonical `signedAt`，v1 字节不动。**

## 回退

回退步骤写在计划 §8。摘要：

- 不合并本 PR，运行时没有变化。
- 合并前 `git revert` 本分支相对 `26b0124` 的提交后，新签发回到 v1。
  实验室里已经签发的 v2 在旧验签器上失败关闭。不要改库把这些行改写成 v1 字节；
  需要继续使用时，用回退后的签发器重新签发并 SUPERSEDE。
- 禁止保留 v2 schema 却从签名输入里拿掉 `signedAt`。
- 禁止 v2 验签失败时回退到 v1 输入。
- 已存 v1 在回退前后都按旧字节验签。本决策不写生产库。

## 后果

- 正面：新签发对象上，替换 `signedAt` 会破坏签名。v1 验签字节不变。
- 负面：已存 v1 的 `signedAt` 仍可被替换。本决策不把它们说成已经可信。
- 负面：lease、ready-evidence、tool-grant 的 `signedAt` 仍在签名外。
- 本决策不声称 M4 通过，不改写已签发 Manifest，不涉及生产部署。

## 后续项（本 ADR 不实现）

QA 非阻塞提示，留作后续卡：

1. `verifyReleaseManifest` 不拒绝未知 schema。只有精确的 `eaagp.release-manifest/v2` 才绑定 `signedAt`；其它 schema 走旧输入。SessionManifest 会拒绝未知 schema，ReleaseManifest 这条路径目前不会。
2. `withKnowledgeContextEntries` 只在 base 正好是 v2 时用 v2 输入重签。其它 schema 调用默认的 `signManifestBody`，签名输入里的 schema 字符串是 v1。未知 schema 的 body 因此可能签出验不过的签名；函数本身不先拒绝。
3. `signManifestBody(digest, env)` 默认签 v1，给手写 v1 夹具用。调用方拿到 v2 body 后如果不传入 `schemaVersion`，签出来的输入与 body 不一致。
