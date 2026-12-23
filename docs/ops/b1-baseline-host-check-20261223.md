# B-1 镜像/源码基线宿主机核对（2026-12-23）

- 执行：B 线只读 SSH 宿主机 `10.0.6.185`；未改生产
- 目标：确认生产镜像 `a038a1f5…` 是否对应 A/C 给出的 B-1 候选 `0235596`（tag `b1-r-0235596`）

## 核对结果
| 项 | 结果 |
|---|---|
| 当前镜像 | `sha256:a038a1f577a72bc587f9f6fe5b2b85b5598d6d8f13fd895bd593628469e4a3c2` |
| `b1-tag.txt` | `b1-tag=sha256:a038a1f5… created=2026-12-10T14:00:46.460349294+08:00 size=92809938` → 与当前镜像一致 |
| 镜像内容标记 | `/app/dist/route-security.js`、`/app/dist/delivery/session-api.js`（dist-only；无 TS 源码） |
| 构建 commit label | 未能从镜像/宿主机记录确认 `0235596`（无明确 build revision 对应记录） |
| `/opt/eaagp/governance` | 旧源：`migrations` 至 v64；`session-store.ts` sha1 `36fa2fbb…` ≠ 基线 `2de16aaf…`；**不是 B-1 源** |
| B0 备份 | `b-1-20261210b/pre` 只有 DB dump/证据；`B0b-MANIFEST.txt` 是 pre 文件清单；**无 B-1 源码归档** |
| 结论 | **不能确认镜像 = `0235596`**；在确认前**不做 backport/部署**（按 A/C 的“不一致→停手”） |

## 需要 A/C/Owner 提供
1. B-1 源码归档/构建记录（对应 `a038a1f5…` 的源码树，或 `0235596` 构建到该镜像的 manifest/build log）
2. 或明确授权以 `0235596` 净源重新构建并在受控窗口替换当前镜像（需备份+回滚）
3. 确认后 B 线按 PR #141 仅 +12 行 backport → 新 tag 镜像 → 受控窗口 → epoch 2/QMS 回归；失败回退旧镜像

## 其他
- 生产现状：health 200 / AUTHZ unset / epoch 2 / 5xx 0；市场窗口关；Grant/订阅 REVOKED；Listing UNLISTED；节点 debug 移除
- PR #141 与 `0235596` 的 `session-store.ts` diff 仅 +12 行（已核），兼容；未部署
- P0-05.IMPL：B 线下一步；PR 开出即同步六项接口；A/C P0-06 等待
