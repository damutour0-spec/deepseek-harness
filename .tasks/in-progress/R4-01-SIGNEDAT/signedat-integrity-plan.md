# R4-01 `signedAt` 完整性方案

| 项 | 内容 |
|---|---|
| 文档 ID | `R4-01-SIGNEDAT-PLAN-2026-12-12` |
| 状态 | 方案已选定，并在本分支实现。不是 M4 通过，不是 `GAPA-R4-01` 父任务完成，不改写已签发对象 |
| 日期 | 2026-12-12 |
| 任务 | R4-01 四项整改之 P1：`signedAt` 完整性。字段清单 §11 |
| 基线 | `feat/eaagp001-ontology-skill` @ `26b0124`（PR #78） |
| 依据 | `.tasks/in-progress/GAPA-R4-01/manifest-field-list-draft.md` §1.4、§11 P1；`governance/src/asset-production.ts`、`governance/src/delivery/schema.ts`、`governance/src/delivery/session-manifest.ts`、`node-agent/session-protocol.mjs` |
| 性质 | 实验室分支。不合并即不进入主线。不连生产，不做数据迁移，不宣布 M4 装载验收通过 |

## 0. 问题

L1 `ReleaseManifest` 与 L2 `SessionManifest` 的 Ed25519 输入是：

```text
EAAGP/<schemaVersion>/<purpose>\n<contentDigest>
```

`contentDigest` 覆盖签名 body，计算时排除 `contentDigest` 与 `signature`。信封 `{alg, keyId, purpose, signedAt, value}` 不进 body digest。`purpose` 与 `schemaVersion` 已经在域分隔里。`signedAt` 不在签名输入里。

因此替换信封上的 `signedAt` 不会使 `edVerify` 失败。审计时间可以被改掉，签名仍然成立。这是字段清单记录的现状，Owner 未把它接受为安全设计。

`createdAt` 在 body 内，已经由 `contentDigest` 覆盖。它不是本卡要修的字段。本卡只处理信封 `signature.signedAt`。

同一构造还用于 `session-lease`、`ready-evidence`、`tool-grant`。本卡不改那三类的签名字节。见 §5。

## 1. 选项

### A. 把 `signedAt` 纳入签名输入，并升级 schema 版本

新签发使用新的 schema 版本。v2 的签名输入是：

```text
EAAGP/<schemaVersion>/<purpose>\n<contentDigest>\n<signedAt>
```

`signedAt` 必须是 `Date.toISOString()` 的原文：`YYYY-MM-DDTHH:mm:ss.sssZ`。验签比较的是这串字符，不把 `2026-12-12T00:00:00Z` 和 `2026-12-12T00:00:00.000Z` 当成同一个值。

版本门控放在 body 的 `schemaVersion` 上。该字段已经进入 `contentDigest`，攻击者不能把它从 v2 改成 v1 而不破坏摘要和签名。验签按 body 上的版本选择输入：

- `eaagp.release-manifest/v1`、`eaagp.session-manifest/v1`：沿用旧输入，不读取 `signedAt`。
- `eaagp.release-manifest/v2`、`eaagp.session-manifest/v2`：必须带上 canonical `signedAt`。缺少、格式不对、或字符被替换，验签失败。
- v2 没有“先试新输入、失败再试旧输入”的回退。有回退时，改掉 `signedAt` 仍能用旧输入验过。

### B. 把 `signedAt` 纳入 `contentDigest`

不采用。`contentDigest` 是 body 的内容身份。`signedAt` 是信封上的签名时刻，不是内容。放进 digest 会让同一份内容因时钟不同而得到不同身份，幂等重签（按 body digest 判断“未变化则原样返回”）会被时间戳打穿。历史对象的内容身份也会变，等于要求重写已签发 Manifest。字段清单要求的是“不能在不破坏签名的情况下替换 `signedAt`”，不是改内容身份。

### C. 绑定可信时间源或服务器时间

不作为本卡的完整性机制。可信时钟或 TSA 解决的是“签发当时的钟是否可信”。存储里的 `signedAt` 只要不在签名输入里，事后仍可被改成另一个看起来合理的时间。E-02 外层 `serverTime` 本身是另一项 P1：它不在签名 Manifest 里，不能拿来证明信封时间。用“`signedAt` 必须接近当前服务器时间”做策略检查，也证明不了历史值未被替换。

TSA 令牌若要成为证据，它自己必须被签名覆盖，或本身就是对 digest 与时间的签名。那是另一种签名对象，不是把现有字段补进输入。本卡不引入 TSA，不改时钟源。

## 2. 推荐

采用选项 A。

理由：

1. 直接满足 §11：替换 `signedAt` 必须破坏 v2 签名。
2. `contentDigest` 继续只表示内容。幂等重签仍比较 body digest，不把签名时刻算进内容身份。
3. 版本在已签名的 body 里，不能靠改信封把 v2 降成 v1。
4. v1 验签字节保持原样，不削弱已有签名。

本分支按此实现，不另留未决的字节布局。布局就是 §1.A 的两行文本。三处实现必须产出同一字节：`governance/src/delivery/schema.ts` 的 `signatureMaterial`、`governance/src/asset-production.ts` 的 `manifestSignatureInput`、`node-agent/session-protocol.mjs` 的 `signatureInput`（节点只对 `eaagp.session-manifest/v2` 追加时间；ReleaseManifest 不在节点验）。

## 3. 兼容性

| 对象 | 处理 |
|---|---|
| 已存 `eaagp.release-manifest/v1`、`eaagp.session-manifest/v1` | 继续按旧输入验签。不重写、不迁移、不重新签名。它们的 `signedAt` 仍然没有完整性。调用方不得把 v1 的 `signedAt` 当成已签名时间 |
| 新签发的 ReleaseManifest、SessionManifest | `schemaVersion` 为对应 v2。签名输入包含 `signedAt` |
| 语义等价地再次签发一条已存 v1 ReleaseManifest | 重建体是 v2，digest 与旧行不同，走 SUPERSEDE 插入新行，不修改旧行。同进程里连续签发的两条 v2 仍按原幂等规则返回未变化的 ACTIVE |
| 在 v1 或 v2 的 ReleaseManifest 上追加 ONTOLOGY / KNOWLEDGE / CONTEXT 后重签 | 沿用 base 的 `schemaVersion`。v2 base 用 v2 输入重签；v1 base 仍用 v1 输入 |
| 旧节点 | 不认识 v2 时按未知 schema 拒绝，fail-closed，不会把 v2 当 v1 验过 |
| 新节点 | v1 与 v2 都接受。v1 的 `signedAt` 仍可被替换而签名仍有效 |
| `session-lease` / `ready-evidence` / `tool-grant` | 仍是 v1 输入。本卡不改它们的字节 |
| 生产库 | 本 PR 不连接、不迁移、不回填 |

不把“拒绝一切 v1”放进本卡。那会让已签发会话无法装载，属于准入门，不是这个完整性补丁。M4 或后续准入可以要求新装载必须是 v2；本卡不打开这道门，也不把它记成已经生效。

`signingKeyId` 与 `signature.keyId` 的一致性已在基线 `5eff32b` 单独 fail-closed。本卡不改那条规则。`alg` 仍固定为 `ed25519`。`purpose` 仍在域分隔里。

## 4. 本分支实现了什么

- 新常量：`eaagp.release-manifest/v2`、`eaagp.session-manifest/v2`。v1 常量保留。
- `issueReleaseManifest` 与 `buildSessionManifest` 签发 v2。
- `verifyReleaseManifest`、`verifyDetached`、`verifySessionManifest`（治理面与节点）按 schema 选择输入。v2 缺少或替换 `signedAt` 则签名无效。
- 节点 `session-client` 接受 v1 和 v2，其它版本仍拒绝。
- 追加重签（ontology、knowledge/context）按 base 的 schema 签名，避免 v2 body 配上 v1 输入。
- `signManifestBody(digest, env)` 的默认仍签 v1。手写 v1 夹具不用改。新签发显式传入 v2。

## 5. 本分支不做什么

- 不重写历史 Manifest，不跑生产迁移。
- 不把 lease、ready-evidence、tool-grant 的 `signedAt` 纳入签名。同一缺口仍在，另卡处理。
- 不改 E-02 外层 `session` / `lease` / `serverTime`。那是另一项 P1。
- 不把 v1 的 `signedAt` 说成已经可信。
- 不宣布 M4 通过，不宣布 `GAPA-R4-01` 父任务完成，不宣布生产准入。装载实验仍是 `GAPA-R4-02`，本文件没有装载实验。

## 6. 测试

随代码执行的检查（不是 M4，也不是装载实验）：

1. v1 签名输入字节仍是 `EAAGP/<schema>/<purpose>\n<digest>`，尾部没有 `signedAt`。治理面与节点一致。
2. v2 输入是上述字符串再加 `\n` 和 canonical `signedAt`。治理面 Release、Session 与节点 Session 一致。
3. 新签发的 ReleaseManifest / SessionManifest 是 v2。替换 `signedAt` 后 `contentDigest` 不变，签名失败。
4. 用 v1 的 schema 去验一个 v2 签名，失败。没有降级成功路径。
5. 非毫秒形式（如去掉 `.000`）在 v2 上直接 `SIG_SIGNED_AT_INVALID`，不进入 `edVerify`。
6. v1 SessionManifest 与 `session-lease` 在替换 `signedAt` 后签名仍然有效。这是有意锁住的残余，避免把未修复的对象写成已修复。
7. 未知 schema（如 `eaagp.session-manifest/v9`）仍拒绝，不降级。

2026-12-12 本机 Node 24.19.0 跑过：`signedat-integrity`、`deliv-session-manifest`、`skill-manifest`、`deliv-node-agent-protocol`，以及 node-agent 的 `session-manifest` 与 `session-ready`（28/28）。这些通过只说明上述用例当时是绿的。

未跑：全量治理回归、真实装载、生产验签。那些结果不能从本文件推断。

## 7. 本文件不声称的事

- 不声称 M4 装载验收通过。四项整改里本卡只覆盖 `signedAt`。其余项未由本 PR 关闭。
- 不声称父任务 `GAPA-R4-01` 完成。
- 不声称历史 Manifest 的 `signedAt` 已经不可篡改。
- 不声称 lease / ready-evidence 的签名时间已经绑定。
- 不声称生产准入。生产仍是 **NOT ADMITTED**。
