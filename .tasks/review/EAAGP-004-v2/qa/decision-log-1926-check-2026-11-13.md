# QA 只读核对：decision-log 19:26 补记

- 时间：2026-11-13 21:04（Asia/Shanghai）
- HEAD：`ed88711`（2026-11-13 19:27:15 +0800，补记 19:18–19:23 裁定及 QA 核对报告）
- 结论：**PASS**

## 一、任务范围

本次只核对 `.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md` 相对备份 `.bak-20261113-2100` 与 HEAD `ed88711` blob 的 19:26 末尾追加。只读，没有修改被验文件，没有 commit，没有 push，没有 stash，也没有建 worktree。

工作区对该文件是已修改状态（相对 HEAD 为 7 insertions），另有大量与本次无关的已修改/未跟踪文件，只记录，未作处理。

## 二、文件、备份、HEAD blob 与追加段

当前 HEAD 为 `ed88711754751da4969ea7623e75d021cb7e94f3`（短哈希 `ed88711`），与 Manager 给出的基线提交一致。`git log -1` 说明为：docs(decision-log): 补记 19:18–19:23 裁定（TC-SEC-06 细化、TC-SEC-07 P0、GW 第二轮范围依据、TC-GW-03 扩展）及 QA 核对报告。提交时间为 2026-11-13 19:27:15 +0800（Asia/Shanghai）。此前 QA 在 `66f9535` 上核过 19:18–19:23，当时该文件 SHA256 即为 `EF0B7C3930275E2731AF51F2417D31519389B25D054DFD1507F41D8F2254B3B3`、36358 字节；该内容现已进入 `ed88711`，blob 的 SHA256 与当时现场值一致。

| 对象 | 字节 | SHA256 | git blob / 备注 |
|---|---|---|---|
| HEAD `ed88711` 中该文件 blob | 36358 | EF0B7C3930275E2731AF51F2417D31519389B25D054DFD1507F41D8F2254B3B3 | `27c75895cb6d0befe3b31ee6a00f38810ab5ba9a` |
| `.bak-20261113-2100` | 36358 | 同上 | `git hash-object` = `27c75895cb6d0befe3b31ee6a00f38810ab5ba9a`，与上列 blob 完全相同 |
| 现文件前 36358 字节 | 36358 | 同上 | 与备份、与 HEAD blob 逐字节相同 |
| 追加段（末尾 794 字节） | 794 | D2CE0C1D9585BA4B06156AE3F344DD9EB88ADDE83EB980130F5F59880F996129 | 与声称一致 |
| 现文件 | 37152 | 9195CD1D70A33F97CD0349579B9232F3DE216482221953DA85AF8701A4A2782C | `git hash-object` = `3db0a5873c3b5bb05670120fecce34ec06150621`；37152 = 36358 + 794 |

以上各项均与 Manager 声称的哈希和长度一致，现场计算没有出入。

## 三、前缀逐字节比较

用字节比较（逐字节扫描 / `Buffer.equals`）：

- 现文件前 36358 字节 = 备份：无差异（第一个差异偏移为 -1），完全相等。
- 现文件前 36358 字节 = HEAD `ed88711` blob：完全相等。
- 备份 = HEAD blob：完全相等。对备份做 `git hash-object` 得到的 blob id，与 `git rev-parse ed88711:.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md` 同为 `27c75895cb6d0befe3b31ee6a00f38810ab5ba9a`。
- 现文件长度 = 基线 36358 + 794；截出的末尾 794 字节 SHA256 与声称的 `D2CE0C1D9585BA4B06156AE3F344DD9EB88ADDE83EB980130F5F59880F996129` 一致。
- 备份与现文件均以 LF 结尾，追加段以 LF 开头（在原文件末尾 LF 之后先空一行再写标题），属于只在末尾追加，没有改动中间内容。
- `git -c core.autocrlf=false diff --stat` 对该文件为 `7 +++++++`（对应第 383–389 行，含空行），与字节级「只追加」结论一致。

## 四、编码检查

对现文件全体（37152 字节）：

- 严格 UTF-8（`TextDecoder fatal: true`）解码通过。
- 不以 `EF BB BF` 开头，无 BOM。
- 全文件没有 CR（`0x0D`）。
- 以 LF（`0x0A`）结尾。
- 解码后没有 U+FFFD。
- 追加段单独做严格 UTF-8 解码也通过。

## 五、追加段内容与四点一致性

追加位于第 383–389 行（备份末行是第 382 行）。原文如下：

```
## 19:26 裁定（Manager，TC-SEC-06 在 AUTH_DISABLED 下的口径）
- QA 在核对 19:18–19:23 补记时提示：auth.ts:102 的 requireTenantAdmin 在 AUTH_DISABLED=true 时会直接放行。口径定为两条：
  - 调用者身份校验跟 requireTenantAdmin 保持一致，AUTH_DISABLED 下不做。该模式没有真实身份，而且禁止在生产启用。
  - 以下校验在 AUTH_DISABLED 下仍然生效：单租户校验（即 19:07 的口径）、禁止自授（包括 dev 身份）、目标用户有效性、审计与事务。
- 在 SEC-05 §14 和代码注释中写明上述两条，并各补一条 AUTH_DISABLED=true 的测试。
- 授予侧补条件（AUTH_DISABLED 的注释、文档和测试）先单独补完送 QA，该批提交之后再把 TC-SEC-06 写入仓库。
```

（第 383 行为空行，上引从第 384 行标题起。）

逐条判定（均为明文写了，不是推断）：

1. **调用者身份校验与 requireTenantAdmin 保持一致，AUTH_DISABLED 下不做（该模式没有真实身份，禁止在生产启用）。** 一致。原文：「调用者身份校验跟 requireTenantAdmin 保持一致，AUTH_DISABLED 下不做。该模式没有真实身份，而且禁止在生产启用。」并点出 `auth.ts:102` 在 `AUTH_DISABLED=true` 时会直接放行。「而且禁止」与要求中的「禁止」同义，属明文。
2. **单租户校验（19:07 口径）、禁止自授（包括 dev 身份）、目标用户有效性、审计与事务在 AUTH_DISABLED 下仍然生效。** 一致。原文：「以下校验在 AUTH_DISABLED 下仍然生效：单租户校验（即 19:07 的口径）、禁止自授（包括 dev 身份）、目标用户有效性、审计与事务。」四项全部点名。
3. **在 SEC-05 §14 和代码注释中写明上述两条，并各补一条 AUTH_DISABLED=true 的测试。** 一致。原文与要求逐字相同。
4. **授予侧补条件先单独补完送 QA，该批提交之后再把 TC-SEC-06 写入仓库。** 一致。原文在「授予侧补条件」后用括号写明范围是「AUTH_DISABLED 的注释、文档和测试」，是对补条件的明示，不是减损或改口径。

四点均无出入、无遗漏。形式三项（前缀=备份=HEAD blob、只末尾追加、编码合规）全部通过。结论为 **PASS**，无条件。

## 六、提示（不是条件）

- 工作区除本文件外还有大量已修改和未跟踪文件，本次未核、未动。其中可见未跟踪文件 `governance/test/sec-role-grant-single-tenant-auth-disabled.test.mjs`，可能与「授予侧补条件」有关，但不在本次核对范围。
- 本补记尚未提交。按裁定，授予侧补条件应先单独补完送 QA，该批提交之后再把 TC-SEC-06 写入仓库；本次按要求不做 commit。

## 七、凭证命令与关键输出

```
git -c core.autocrlf=false rev-parse HEAD
ed88711754751da4969ea7623e75d021cb7e94f3

git -c core.autocrlf=false log -1 --format="%h %cI %s"
ed88711 2026-11-13T19:27:15+08:00 docs(decision-log): 补记 19:18–19:23 裁定（TC-SEC-06 细化、TC-SEC-07 P0、GW 第二轮范围依据、TC-GW-03 扩展）及 QA 核对报告

git -c core.autocrlf=false rev-parse ed88711:.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md
27c75895cb6d0befe3b31ee6a00f38810ab5ba9a

git -c core.autocrlf=false cat-file -s 27c75895cb6d0befe3b31ee6a00f38810ab5ba9a
36358

git -c core.autocrlf=false hash-object .tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md.bak-20261113-2100
27c75895cb6d0befe3b31ee6a00f38810ab5ba9a

git -c core.autocrlf=false hash-object .tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md
3db0a5873c3b5bb05670120fecce34ec06150621

git -c core.autocrlf=false diff --stat -- .tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md
 .tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md | 7 +++++++
 1 file changed, 7 insertions(+)
```

SHA256 由 Node `crypto.createHash('sha256')` 对 `fs.readFileSync` / `git cat-file blob` 的原始字节计算；前缀比较用逐字节扫描。Node 为 `C:\Program Files\nodejs\node.exe`（v24.19.0）。

本次只读核对，没有 commit。
