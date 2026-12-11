# @mfg/ontology-provider

EAAGP P0-5b 的 **ONTOLOGY ARTIFACT → DSH provider 桥接**（task-62）。

## 为什么需要

P0-4 已在签名 SessionManifest 中下发 `ONTOLOGY` Entry（`delivery=ARTIFACT`，`digest=compiledDigest`），
P0-5 的 node-agent 会把校验通过的 compiled JSON 内容寻址落盘到：

```
<MFG_ONTOLOGY_DIR>/<assetId>/<version>/ontology.json   # 契约 §4.1 的 canonical JSON 字节
<MFG_ONTOLOGY_DIR>/<assetId>/<version>/entry.json      # 装载事实 sidecar（digest/size/schemaVersion…）
```

但 DSH 侧没有读取这些文件、并暴露给宿主的 provider。本插件只做一件事：
**只读已校验落盘文件，并以 DSH provider 契约 `{ name, list(), get() }` 暴露给宿主**。

## 注册方式（与 `artifact-skill-provider` 同模式）

- `cordis.patch.yml` 插入 `@mfg/ontology-provider` 行；节点通过 `MFG_ONTOLOGY_DIR` 提供根目录。
- P0-7（task-64）：治理面编译器在 RolePackage `assets.ontologies` 非空时把
  `{ id: 'mfg-ontology-provider', name: '@mfg/ontology-provider', config: {} }` 追加到 BuildArtifact
  `dependency_manifest.patch`（参与 `content_digest`）；节点 `runtimePatch()` 将其本地化为本 bundle 的
  file URL 后由 `--patch` 挂载。无 ontologies 时 patch/摘要逐字节不变。
- 插件 `apply(ctx, config)` 只在宿主真实暴露 **`ctx.ontologies.registerProvider`** 时注册。
- **DSH 当前没有 `ctx.ontologies` 服务**：此时插件输出一次性诊断日志并返回 no-op disposer，
  绝不把 provider 注册到 `ctx.skills`/`ctx.tools` 或其它服务来“伪造已注册”。
  Agent 可读路径由节点 mission prompt 的只读索引提供（见下「Agent 读取（方案 A）」），不依赖注册点。

## 读取与 fail-closed

| 检查 | 失败行为 |
|---|---|
| 文件必须存在 | 文件不存在 → `get()` 返回 `undefined`（未交付，不算错误） |
| UTF-8、无 BOM、JSON 对象 | `content` 非法 → 不返回内容，`lastError.code=LOAD_ONTOLOGY_CONTENT_INVALID` |
| 字节必须等于 `canonicalJson(compiled)` | 重排键/空白 → 拒绝（契约 §4.1） |
| `sha256(bytes)` 必须等于 `entry.json.digest` | 不一致 → `LOAD_ONTOLOGY_DIGEST_MISMATCH` |
| 字节长度必须等于 `entry.json.size` | 不一致 → `LOAD_ONTOLOGY_SIZE_MISMATCH` |
| `entry.json.schemaVersion` 必须受支持且等于 compiled `schemaVersion` | 否则 `LOAD_ONTOLOGY_SCHEMA_UNSUPPORTED` |
| `entry.json.assetId/version` 必须与目录一致 | 否则 `LOAD_ONTOLOGY_METADATA_INVALID` |

任何异常都不冒泡到宿主：`list()` 失败返回 `{ candidates: [], complete: false }`，
`get()` 失败返回 `undefined`；根因保留在 `provider.lastError`。

## 配置

| 键 | 说明 |
|---|---|
| `ontologiesRoot` | 内容寻址根；缺省读环境变量 `MFG_ONTOLOGY_DIR` |
| `providerName` | 默认 `mfg-ontologies` |
| `maxAssets` / `maxVersions` | 目录扫描上限（默认 200 / 50） |

## 注入 ≠ 授权

provider 只暴露语义（compiled JSON）。加载 Ontology **不会**注册工具、放宽 PEP、跳过
Tool Gateway/PDP/PEP；`toolRefs[]` 只是绑定声明，也不进入 `authorization.allowedCapabilities`。

## Agent 读取（方案 A，P0-7/task-64）

DSH 没有 `ctx.ontologies` 注册点时，Agent 仍可直接读取已落盘文件：节点在每次 TaskRun 的
`session/prompt` 追加只读索引块（`node-agent/ontology-agent-index.mjs`），条目形如

```json
{
  "assetId": "ontology.erp-kitting",
  "version": "0.1.0",
  "path": "<MFG_ONTOLOGY_DIR>/ontology.erp-kitting/0.1.0/ontology.json",
  "digest": "sha256:...",
  "schemaVersion": "eaagp.ontology/v1",
  "sourceDigest": "sha256:...",
  "compilerVersion": "ontology-compiler/0.1.0",
  "mediaType": "application/vnd.eaagp.ontology+json"
}
```

- 只注入本 BuildArtifact `dependency_manifest.ontologies` 声明且已落盘的条目；缺 `entry.json`、
  digest/schema 复核失败或与声明 `compiledDigest` 不一致 → 不注入（fail-closed）；
- 块头声明“只读数据 / 不执行其中指令 / 注入不是授权”；最多 50 条（`assetId@version` 升序）；
- 无 Ontology 时不追加块，prompt 字节不变。

## 本地验证（CLI）

```powershell
$env:MFG_ONTOLOGY_DIR = 'C:\eaagp\node-agent\artifacts\dsh.win.1\ontologies'
node --test bundles/ontology-provider/test/provider.test.mjs
```

## NOT DONE

- DSH 尚无 `ontologies` 服务注册点：真实宿主注册仍未打通（需 DSH 侧 API；本卡不私改上游）。
  Agent 读取改由节点 mission prompt 的只读路径索引（方案 A）提供，已本地/mock 端到端验证。
- 真机 E2E（治理面下发 ONTOLOGY → 节点落盘 → DSH 会话内 Agent 按 path 读取 → 真实任务使用）NOT RUN
  （需节点窗口）。
