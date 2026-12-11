# 场景 A adopt + QMS Tool v1.0.1 发布（2026-11-27）

## 1. 场景 A：Knowledge 资产 + adopt 现有 RAGFlow 数据集（PASS）
| 项 | 值 |
|---|---|
| Knowledge 资产 | `knowledge.mfg-quality`（kind=knowledge，tenant-a） |
| Version | `knowledge.mfg-quality@1.0.0`（FROZEN，schema `eaagp.knowledge/v2`） |
| contentDigest | `sha256:c9f343cb4ed2232db5499876f875f17beee108cd8e082f0ce1ac38c6c0d39b61`（API 复算一致） |
| Index Build | `kib.24a4b086-8128-45da-ab2e-fc59588d75e5`（adopt，**PUBLISHED**） |
| engineDataset | `eaagp-scenario-a` = `de1d384e13404aeba04efa14754a619b`（4 文档 / 39 chunks） |
| engineIndexVersion | `ds-8201d59d73d7` |
| 验证探针 | query=`隔圈 检查手顺 外观 尺寸`，topK=5；observed itemCount=**5**、digestAlgorithm=`sha256(text)`、engineIndexVersion=`ds-8201d59d73d7`；failures=[] |
| 引擎调用 | **仅 getDataset + retrieve**（adopt 无 upload/parse；P1-15 断言） |

## 2. QMS Tool v1.0.1（freeze/评估/发布，PASS）
| 项 | 值 |
|---|---|
| Tool 资产 | `tool.qms.search_quality_records`（kind=tool，tenant-a） |
| 版本 | `1.0.1`（**PUBLISHED**，eval=passed） |
| content_digest | `sha256:80039f3609413c025c44c07bf2594664b6dc808d34c635ace3a94e96227bebb4` |
| 输入/输出 digest | `f5101b10…22af216f` / `bfc740c7…ac4bf6331` |
| 评估 | `aer.1795745618920`：contentDigest/secretScan/dependencyClosure/schemaContent 全 passed；sourceDeclared warning |
| MCP Server 依赖 | `mcp-server-qms@1.0.0`（FROZEN，digest `sha256:ab131ec1…16fb5`，toolAllowlist 含 qms.search_quality_records） |
| 操作脚本 | `deploy/qms-tool-freeze2.mjs`、`deploy/qms-tool-eval-publish.mjs`、`deploy/scenario-a-setup.mjs` |

## 3. 剩余（场景 B E2E）
1. RolePackage（引用 `tool.qms.search_quality_records@1.0.1`）→ `POST /api/v1/tool-build-artifacts`
2. PackageRelease + ReleaseManifest（TOOL Entry digest=content_digest）
3. SessionManifest 签发（Grant.allowedCapabilities.tools 精确版本）
4. 节点 `QMS_MCP_ENABLED=true` → RIT → `tools/call` → `tool_invocations.tool_version_id=...@1.0.1`
5. 审计/工具门/失败路径

## 4. NOT RUN
- 场景 B 全链（上述 1–5）
- RAGFlow 真实写链（P1-15b）
- Runtime Resolve 会话链（需要 PUBLISHED SessionManifest）
