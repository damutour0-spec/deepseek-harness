# ACX-A-TYPE-SKILL.SINGLE-SOURCE

实验室修复。没有合并，没有连接生产。

PR：https://github.com/damutour0-spec/deepseek-harness/pull/95
分支：`lab/acx-a-type-skill-single-source`

## 回归

DSH 复核判 CONDITIONAL PASS。核心单源通过之后，只改 `version` 的 PATCH 仍返回 200：

1. 注册 1.0.0，正文 `# A`。
2. PATCH 到 1.1.0，正文 `# B`。旧表 `skill.content_digest` 仍是 `# A` 的 Digest。权威行是 `skill.<name>@1.1.0`，Digest 是 `# B`。
3. 再 `PATCH {version:'1.0.0'}`。`contentChanged` 为 false，所以不做权威版本校验。`skill.version` 被拨回 1.0.0。
4. GET 正文仍是 `# B`，但 1.0.0 没有权威行，Digest 退回冻结的旧列，于是是 `# A` 的 sha256。

修复：只改 version、正文 Digest 不变时，目标必须已有权威行，且该行 Digest 等于当前正文。否则 409 `IMMUTABLE_SKILL_VERSION`，不改 `skill` 行。GET 在没有权威行时，只有与当前正文一致的旧列才能当作 Digest。

## 命令与边界

Node v24.19.0。`postgres --version` 为 `postgres (PostgreSQL) 18.4`（embedded-postgres，`@embedded-postgres/windows-x64`）。

PostgreSQL 16 未跑。全量 `npm test` 未跑。

本机 Windows 用户名不是合法 UTF-8。embedded 18.4 的 `--encoding=UTF8` initdb 在 post-bootstrap 失败：`invalid byte sequence for encoding "UTF8": 0xc1 0xf5`。测试捕获这个错误后用 `--locale=C --encoding=SQL_ASCII` 再初始化一次。日志为 `starting PostgreSQL 18.4 on x86_64-windows`。SQL_ASCII 不转换字节。没有使用 PostgreSQL 16，没有设置 `SKILL_SINGLE_SOURCE_PG_URL`。

```
node --import tsx --test --test-reporter=spec test/skill-manifest.test.mjs
node --import tsx --test --test-reporter=spec test/skill-single-source.test.mjs
npx tsc -p tsconfig.json --noEmit
```

`skill-single-source` 按 `governance/scripts/migrate-up.mjs` 应用 80 个迁移（applied=80 skipped=0）。

## 结果

`skill-manifest.test.mjs`：32 pass / 0 fail。覆盖只改 version 回到 1.0.0（无权威行）以及从 1.2.0 只改 version 回到 1.1.0（Digest 不符），两者都是 409，GET 的正文与 contentDigest 仍是一对。

`skill-single-source.test.mjs`：1 pass / 0 fail。隔离库里 `# A` → `# B` 之后 `PATCH {version:'1.0.0'}` 为 409；旧表 Digest 仍是 `# A`；正文保持 `# B`；GET 的 contentDigest 是 `# B`。随后 `# C` / 1.2.0 再只改 version 到 1.1.0 也是 409，GET 仍是 `# C` 与其 Digest。

`tsc -p tsconfig.json --noEmit` 退出码 0。
