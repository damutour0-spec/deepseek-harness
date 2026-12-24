| id | status | title |
|---|---|---|
| ENV | PASS | 隔离库 / AUTH_DISABLED=false / 迁移 |
| M1 | PASS | Active Grant 受保护工具 PERMIT，会话不终止 |
| M2 | PASS | 撤权后新 DENY 终止；旧 ALLOW 不重放；旧 epoch/旧 DENY 409 |
| M9 | PASS | Release/Digest/TaskRun 历史列未改写 |
| M10 | PASS | PR-C 后 C 撤权不写 session/lease/task_run；终止由 B/RUN 完成 |
| M3 | PASS | Expired Grant 新 DENY GRANT_EXPIRED 同链终止 |
| M4 | PASS | DENY_ONLY：GRANT_NOT_FOUND 不终止；GRANT_TENANT_REQUIRED 工具门不可构造 |
| M5 | PASS | 179 同租户非 Grant 岗位节点 DENY_ONLY，会话保持 READY |
| M6 | PASS | 跨租户/未认证/无权限 401/403/404，不终止，Decision 保留 |
| M8 | PASS | 503/502 映射可构造项 |
| M7 | PASS | Lease≠Decision：无新 Decision 不执行；Lease 失效不进 RUNNING |
| TOOLGRANT | NOT RUN | 字面 ToolGrant（tool_grant / TOOL_GRANT_INVALID）撤权 |
| QMS | NOT RUN | 真实 QMS MySQL / DB HTTP 工具门 |
