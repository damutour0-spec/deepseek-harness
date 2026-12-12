# R4-01 签名密钥一致性：兼容性

| 项 | 内容 |
|---|---|
| 状态 | 实验室验签整改。不是 `GAPA-R4-01` 草案接受，不是 M4 通过，生产仍是 NOT ADMITTED |
| 基线 | `feat/eaagp001-ontology-skill` @ `add87856d66a7643223ec5b63825a129baf085ff` |
| 行为 | 验签要求 `manifest.signingKeyId === signature.keyId`。不一致或 body 密钥标识缺失时 fail-closed，不静默放行，不改已落库的 Manifest |

## 签发路径是否会写出不一致

主线上的签发函数把 body 与信封写成同一把密钥：

- L1 `issueReleaseManifest` 用 `loadReleaseSigningConfig().keyId` 写入 body `signingKeyId`，`signManifestBody` 把同一 `keyId` 写入 `signature.keyId`。插入 `release_manifest.signing_key_id` 时取的也是 `signature.keyId`。
- 幂等重发复用已存 ACTIVE 行的 `signingKeyId`，不重新签名。原先一致的行仍然一致。原先不一致的行不会被改写，之后验签拒绝。
- L2 `buildSessionManifest` 写 `signingKeyId: input.signing.keyId`，并用同一个 `input.signing` 调用 `signDetached`。
- `signingKeyId` 随 PR #38（`cb4c7d0`）进入主线，与上述签发写法同时出现。仓库里没有“有信封、body 没有 signingKeyId”的另一代 schema。
- 测试夹具（`deliv-fixture.mjs`、`session-fixtures.mjs`）把 `signingKeyId` 设成签名密钥的 `keyId`。仓库内没有一份已提交的 Manifest 样本是 body 与信封密钥不一致的。
- PR #76 的 42 个 CI 失败也不是库里的历史行。`p1-manifest-knowledge-context.test.mjs`、`p1-runtime-resolve.test.mjs`、`p1-10-manifest-wiring.test.mjs` 的手写 ReleaseManifest 只调用 `signManifestBody`，body 漏了 `signingKeyId`。其中「历史 KB/MEMORY」测的是 P0 条目形态（`KB`/`MEMORY` 仍可验签），不是一份已落库且密钥不一致的 Manifest。夹具已改为写入与信封相同的 `loadReleaseSigningConfig().keyId`，条目形态不变。

因此，按现行签发代码产生的 Manifest 继续通过验签。本变更不增加放行开关。

## 会开始失败的输入

下面这些以前可以只靠信封验签通过，现在拒绝：

| 输入 | 结果 |
|---|---|
| body `signingKeyId` 与 `signature.keyId` 不同，且信封签名对信封密钥有效 | L1 抛 `422 MF_SIGNING_KEY_MISMATCH`；L2 治理面与节点 `ok: false`，错误码 `SM_SIGNING_KEY_MISMATCH` |
| body 缺少 `signingKeyId`，或不是非空字符串 | 同上，fail-closed |
| 信封缺失或 purpose 不对（L1 `verifyReleaseManifest`） | 仍是 `422 MF_SIGNATURE_MISSING`，既有错误码不变 |
| 密钥标识一致但密钥不在信任库，或签名值无效 | 仍走原来的 `MF_KEY_UNTRUSTED` / `MF_SIGNATURE_INVALID` / `SM_SIGNATURE_INVALID` |

`withKnowledgeContextEntries` 重签时保留原来的 body `signingKeyId`，信封改用当前环境的发布密钥。环境密钥没变时，两者仍然相同，既有重签测试继续通过。环境密钥已经换成另一把时，重签结果会在验签处被拒绝。本 PR 不改这个生产者，也不把这种结果当成合法历史放行。要让新密钥生效，必须用新密钥重写 body `signingKeyId` 后再签。

## 不做的事

- 不迁移、不回填、不改生产库里的 `release_manifest` 或会话 Manifest。
- 不把不一致的历史行标成合法。若库里真有手工改过的不一致行，读取验签会失败，需要按现行签发规则重新签发。本仓库没有这样的已提交样本，也没有在生产库上查过。
- 不改 Lease 验签。Lease 不在这次 R4-01 的 Manifest 验签范围内。
- 不把 `GAPA-R4-01` 字段清单草案的其余未决项标成已决定，不宣 M4 通过。
