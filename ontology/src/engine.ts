/**
 * 本体引擎骨架：函数执行器（只读）+ 动作执行器（五段写管线）
 * 对应《Ontology建设思路与技术路线》3.1 引擎分层。
 * 全部业务实现点以 TODO(impl) 标注，本文件只负责**结构正确**。
 */

import { ActionType, FunctionType, OntologyModel } from './types';

// ── 运行上下文：谁在调用（身份透传，v2 权限模型第一层） ─────────────────
export interface CallContext {
  userId: string;                 // 会话用户（经企业 IAM）
  sessionId: string;              // DSH 会话 ID（审计关联）
  agentId: string;                // 调用 Agent
  roles: string[];                // 用户角色
  workspaceTenant: string;        // 租户（多租户隔离）
}

// ── 审批应答（对接 DSH approval seam 或企业审批中心） ───────────────────
export interface ApprovalOutcome {
  decision: 'allowed' | 'rejected' | 'cancelled' | 'unavailable';
  approver?: string;
}

// ── 对象仓库：物化存储（PostgreSQL 主 + Redis 缓存） ────────────────────
export class ObjectStore {
  constructor(private dbUrl: string) {} // TODO(impl): pg 连接池 + 物化视图查询

  /** 行级权限在 SQL 层注入（Row-Level Security 语义，运行时强制，模型不可绕过） */
  async query<T>(sql: string, params: Record<string, unknown>, ctx: CallContext): Promise<T[]> {
    // TODO(impl):
    //  1. 解析 SQL 中的 :name 参数
    //  2. 注入租户/角色过滤子句: WHERE ... AND tenant = :tenant AND <roleScope>
    //  3. 执行 LIMIT :maxRows
    //  4. Redis 缓存热查询（key: hash(sql+params+roles)）
    void this.dbUrl; void params; void ctx;
    throw new Error('ObjectStore.query: TODO(impl) 接入 PostgreSQL');
  }
}

// ── 函数执行器（只读查询） ──────────────────────────────────────────────
export class FunctionExecutor {
  constructor(private store: ObjectStore) {}

  /** 由 MCP 网关调用；返回结构化的查询结果 */
  async execute(fn: FunctionType, args: Record<string, unknown>, ctx: CallContext): Promise<unknown> {
    // ① 参数校验：required 完整性 + 类型（zod 由网关层生成，这里兜底）
    for (const p of fn.params) {
      if (p.required && args[p.name] === undefined) {
        throw new Error(`query_${fn.name}: 缺少必填参数 ${p.name}`);
      }
    }
    // ② 权限判定：用户角色是否含函数权限点（第二层：功能权限）
    this.assertPermission(fn.permission, ctx);

    // ③ 路由到 impl（sql / api / graphql）
    switch (fn.impl.kind) {
      case 'sql':
        // TODO(impl): 参数绑定 + 行数上限注入 + 脱敏字段处理
        return this.store.query(fn.impl.sql!, { ...args, maxRows: fn.maxRows }, ctx);
      case 'api':
        // TODO(impl): 经数据网关转发（身份透传、限流、审计），见 v2 方案 2.4
        return this.callApi(fn.impl.api!, args, ctx);
      case 'graphql':
        throw new Error('graphql impl 未实现');
    }
  }

  private assertPermission(perm: string, ctx: CallContext) {
    // TODO(impl): 角色-权限映射表（RBAC），由策略引擎（OPA/Cedar）执行
    void perm; void ctx;
  }

  private async callApi(spec: any, args: Record<string, unknown>, ctx: CallContext): Promise<unknown> {
    // TODO(impl): fetch 封装 + 占位符替换 + 网关签名 + 超时
    void spec; void args; void ctx;
    throw new Error('callApi: TODO(impl)');
  }
}

// ── 动作执行器：五段写管线 ──────────────────────────────────────────────
// 鉴权 → 校验/幂等 → 审批 → 执行 → 审计/补偿
// （对应 v2 方案 3.3 Action 执行管线；补偿为 Saga 式）
export class ActionExecutor {
  constructor(
    private store: ObjectStore,
    private approval: (req: { action: string; level: string; reason: string }, ctx: CallContext) => Promise<ApprovalOutcome>,
    private audit: (evt: Record<string, unknown>) => Promise<void>,
  ) {}

  async execute(action: ActionType, args: Record<string, unknown>, ctx: CallContext): Promise<{ success: boolean; result?: unknown }> {
    // ① 鉴权：Action 权限 ∧ 对象级权限（v2 三层叠加，运行时强制）
    this.assertPermission(action, ctx);

    // ② 业务校验 + 幂等键
    this.runValidations(action, args);
    const idemKey = this.idempotencyKey(action, args); // TODO(impl): 幂等存储（Redis SETNX）

    // ③ 审批（L1 自动放行 / L2 主管 / L3 双签）
    const reason = String(args.reason ?? '');
    if (action.approval.required) {
      const outcome = await this.approval(
        { action: action.name, level: action.approval.level, reason },
        ctx,
      );
      if (outcome.decision !== 'allowed') {
        await this.audit({
          event: 'action/rejected', action: action.name, idemKey, ctx, outcome,
        });
        return { success: false };
      }
    }

    // ④ 执行前快照（审计 recordBeforeAfter）
    const before = action.audit.recordBeforeAfter ? await this.snapshotBefore(action, args, ctx) : null;

    try {
      // ⑤ 执行段：按 mode 分支（修正后：Agent 不代执行，发起受控变更）
      //    change-request：生成变更请求 → 路由到对应系统人工队列 → 回执跟踪
      //    managed-api   ：调用源系统标准业务服务（校验/事务/规则在系统内）
      //    recommend-only：只输出变更建议，不发起任何写
      const result = await this.callExecution(action, args, ctx);
      await this.audit({
        event: 'action/requested', action: action.name, idemKey, ctx, before, result,
      });
      return { success: true, result };
    } catch (err) {
      // ⑥ 失败补偿（修正后）：撤销/驳回变更请求，而非直接回滚源数据
      await this.compensate(action, args, ctx, err);
      await this.audit({
        event: 'action/compensated', action: action.name, idemKey, ctx, error: String(err),
      });
      return { success: false };
    }
  }

  private assertPermission(action: ActionType, ctx: CallContext) {
    // TODO(impl): ① Action 权限（角色）∧ ② 对象级权限（目标对象行可见可写）
    // 由策略引擎（OPA/Cedar）执行叠加判定；不通过直接抛错
    void action; void ctx;
  }

  private runValidations(action: ActionType, args: Record<string, unknown>) {
    // TODO(impl): 求值 action.validations 表达式（如 order.status in [...], newDueDate > today()）
    // 失败抛 ValidationError，不走补偿（业务拒绝而非执行失败）
    void action; void args;
  }

  private idempotencyKey(action: ActionType, args: Record<string, unknown>): string {
    // TODO(impl): 按 action.idempotency 表达式构造键；重复键直接返回已执行结果
    void action; void args;
    return `${action.name}:${JSON.stringify(args)}`;
  }

  private async snapshotBefore(action: ActionType, args: Record<string, unknown>, ctx: CallContext) {
    // TODO(impl): 读取目标对象当前状态（供审计与补偿）
    void action; void args; void ctx;
    return null;
  }

  private async callExecution(action: ActionType, args: Record<string, unknown>, ctx: CallContext): Promise<unknown> {
    // 执行段按 mode 分支（ontology.yaml actions[].execution）
    switch (action.execution.mode) {
      case 'change-request': {
        // 模式 A（推荐）：生成变更请求 → 路由到对应系统人工队列 → 回执驱动状态
        // ① createChangeRequest: 持久化 { requestId, action, args, status: 'pending', idemKey, actor: ctx }
        // ② route: 投递到 action.execution.routing 指定的系统队列/审批流（如 ERP 人工处理队列）
        // ③ return { requestId, status: 'pending', targetSystem, queue }
        // 回执（异步）：源系统确认后由 webhook/轮询更新状态 pending→approved→executed/rejected
        // 审计：action/requested（发起链）+ action/executed（源系统回执，由回执处理器落）
        // TODO(impl): 变更请求存储 + 队列投递 + 回执订阅
        void action; void args; void ctx;
        throw new Error('change-request: TODO(impl) 生成变更请求并路由到 ' + (action.execution.routing?.targetSystem ?? '?'));
      }
      case 'managed-api': {
        // 模式 B：调用源系统标准业务服务（非裸表/非拼 SQL），校验/事务/规则在系统内
        // TODO(impl): 经数据网关转发 action.execution.api（身份透传/限流/审计）
        void action; void args; void ctx;
        throw new Error('managed-api: TODO(impl) 调用源系统业务服务');
      }
      case 'recommend-only':
      default:
        // 模式 C：Agent 只输出变更建议（含目标值/原因/影响），由业务人员在系统内操作
        // TODO(impl): 生成建议记录（建议本身可审计），不发起任何写
        void action; void args; void ctx;
        return { mode: 'recommend-only', note: '仅建议，需人工在源系统内执行' };
    }
  }

  private async compensate(action: ActionType, args: Record<string, unknown>, ctx: CallContext, err: unknown) {
    // TODO(impl): 按 mode 处理：
    //   change-request：调用 compensation.steps（如 cancel_change_request → 撤销/驳回请求）
    //   managed-api   ：按 Saga steps 反向调用源系统业务服务（每步失败记审计并升级人工）
    //   recommend-only：无需补偿（未发起写）
    void action; void args; void ctx; void err;
  }
}

// ── 引擎装配 ─────────────────────────────────────────────────────────────
export class OntologyEngine {
  functions: FunctionExecutor;
  actions: ActionExecutor;

  constructor(model: OntologyModel, store: ObjectStore, deps: { approval: ActionExecutor['approval']; audit: ActionExecutor['audit'] }) {
    void model; // TODO(impl): 模型索引（name -> FunctionType/ActionType）
    this.functions = new FunctionExecutor(store);
    this.actions = new ActionExecutor(store, deps.approval, deps.audit);
  }
}
