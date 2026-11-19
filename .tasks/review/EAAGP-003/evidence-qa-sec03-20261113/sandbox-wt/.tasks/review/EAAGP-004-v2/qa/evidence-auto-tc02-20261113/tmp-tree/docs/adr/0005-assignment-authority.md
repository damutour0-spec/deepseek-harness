# 0005. Assignment 是发布与调度的最小权威单元

- 状态：accepted
- 日期：2026-11-02
- 决策人：项目所有者确认 D1
- 关联：《系统交互与时序图 v3.1》D1、D3

## 背景

旧主链以 RuntimeInstance 的 `desired_release_id` 为部署目标，TaskRun 按实例创建和轮询。这会把“实例进程健康”误当成“岗位版本已就绪”，也没有完整冻结任务实际使用的 Artifact、Runtime 和 ContextSnapshot。

## 决策

1. **RuntimeAssignment 是发布与调度的最小权威单元。** 岗位任务必须指定 Assignment；中心同时校验 Assignment 和 RuntimeInstance 的接单条件。
2. RuntimeInstance 保留运行健康、激活产物和旧版默认 Release。实例默认 Release 只用于没有 Assignment 的旧节点兼容，不覆盖 Assignment。
3. Assignment 区分两类接单事实：
   - `accept_new_tasks`：中心 Desired 接单意愿；
   - `observed_accept_new_tasks`：节点根据实际激活结果上报的可接单事实。
4. Assignment 的 `ready` 由服务端根据 Desired 与 Observed 的 Artifact/digest 是否一致计算，客户端不能直接声明 ready。
5. TaskRun 创建时由中心从 Assignment 派生并冻结 `assignment_id`、PackageRelease、RolePackage、Artifact、Runtime 和 ContextSnapshot。客户端提供不一致的 Release 或 RolePackage 时返回 409。
6. 旧调用只传 `runtimeInstanceId` 时，仅在实例恰好存在一个 Assignment 的情况下兼容解析；没有或有多个 Assignment 时返回 `ASSIGNMENT_REQUIRED`。
7. 节点按 Assignment 轮询 DISPATCHING TaskRun，执行前再次核对 Assignment、固定 Release、固定 Artifact 与当前激活证据。
8. 当前一个 DSH 进程只有一个 active Artifact。仅允许接单的 Assignment 驱动激活；若这些 Assignment 指向不同 Release，节点必须 fail closed 并上报 drift，不得来回激活。暂停接单的 Assignment 保留历史 Desired，但不驱动版本切换；多岗位多产物并行不在本次能力承诺内。

## 实现边界

- 数据库迁移：`migration-v31-assignment-authority.sql`，已应用到本机正式 PostgreSQL，升级前备份位于 `.runtime/backups/`。
- 治理接口、节点协议和控制台已按本决策修改，并通过隔离 PostgreSQL 全链路回归。
- 独立真实 DSH 验收已通过：TaskRun `run.1793591718720` 为 COMPLETED，固定 ContextSnapshot 为 `ctx.run.1793591718720`，证据事件已入库；临时节点验收后已上报 offline。
- 本机正式治理容器已升级，15 条历史测试 Assignment 已暂停且保留发布记录。正式 `node-dsh-02` 的 SYSTEM 进程尚未获得管理员权限重启，因此不能宣称该常驻节点已加载新协议。
- 本次未实现 PDP 完整预检、签名命令投递、多 Artifact 并行和运行中任务热切换。

## 后果

- 新控制台只允许从已收敛且可接单的 Assignment 创建 TaskRun。
- 历史无 Assignment 的 TaskRun 保留读取和旧节点兼容路径；新任务不应继续绕过 Assignment。
- 发布目标改变后 Assignment 重新进入 pending，节点必须重新收敛才能接单。
- 调度依据和审计事实更明确，但正式升级需要治理面、数据库和节点协调发布。
