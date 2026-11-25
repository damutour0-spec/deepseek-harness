// P0-7（task-67）测试夹具：PDP 假策略库 + 授权器 + 审计 sink。
//
// 只用于测试：不连接真实 DB/PDP/ERP；授权语义与 governance/src/pdp.ts 的 SQL 形状一致
// （loadPolicySnapshot 读全表；evaluateDecision 按 subject/resource/action/data_scope 过滤）。
import { createMemoryErpAuditSink } from '../../src/integrations/erp-audit.ts';
import { createPdpErpWriteAuthorizer } from '../../src/integrations/erp-write.ts';

/** 允许 kitting-operator 执行 erp.update_work_order_status（资源 erp.work-order:*）。 */
export const ERP_ALLOW_POLICY_ROWS = Object.freeze([
  {
    id: 1,
    subject: 'kitting-operator',
    resource: 'erp.work-order:*',
    action: 'erp.update_work_order_status',
    data_scope: null,
    effect: 'allow',
  },
]);

export const ERP_DENY_POLICY_ROWS = Object.freeze([
  {
    id: 2,
    subject: 'kitting-operator',
    resource: 'erp.work-order:*',
    action: 'erp.update_work_order_status',
    data_scope: null,
    effect: 'deny',
  },
]);

/** 与 pdp.ts 两条查询同形的假 DB（不启动 Postgres）。 */
export function createFakePolicyDb(rows = ERP_ALLOW_POLICY_ROWS) {
  const policyRows = rows.map((row, index) => ({ id: row.id ?? index + 1, ...row }));
  return {
    rows: policyRows,
    async query(text, values = []) {
      if (/FROM policy\s+ORDER BY id/i.test(String(text))) {
        return { rows: policyRows.map((row) => ({ ...row })) };
      }
      const [subjects, resource, action, scope] = values;
      const allowedSubjects = Array.isArray(subjects) ? subjects : [];
      const matched = policyRows.filter((row) => {
        const pattern = String(row.resource ?? '').replace(/\*/g, '');
        return allowedSubjects.includes(row.subject)
          && String(resource ?? '').startsWith(pattern)
          && (row.action === '*' || row.action === action)
          && (row.data_scope === null || row.data_scope === undefined || row.data_scope === '*' || row.data_scope === scope);
      });
      return { rows: matched.map((row) => ({ ...row })) };
    },
  };
}

export function createAllowAuthorizer(options = {}) {
  return createPdpErpWriteAuthorizer({ db: createFakePolicyDb(options.rows ?? ERP_ALLOW_POLICY_ROWS) });
}

export function createDenyAuthorizer(options = {}) {
  return createPdpErpWriteAuthorizer({ db: createFakePolicyDb(options.rows ?? ERP_DENY_POLICY_ROWS) });
}

export function createNoPolicyAuthorizer() {
  return createPdpErpWriteAuthorizer({ db: createFakePolicyDb([]) });
}

/**
 * 审计 sink：第 `failAfter` 次成功 append 之后开始失败（模拟审计后端不可用）。
 * `failAfter = Infinity` → 永远成功；默认 0 → 第一次即失败。
 */
export function createFlakyAuditSink({ failAfter = 0 } = {}) {
  const inner = createMemoryErpAuditSink();
  const state = { appends: 0 };
  return {
    get appends() {
      return state.appends;
    },
    async append(event) {
      if (state.appends >= failAfter) {
        throw new Error('audit backend unavailable');
      }
      state.appends += 1;
      return inner.append(event);
    },
    list: () => inner.list(),
    verify: () => inner.verify(),
  };
}

/** 记录调用的 fake fetch（real 模式负向测试；不访问网络）。 */
export function createFakeFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, headers: { ...init.headers }, body: init.body ?? null, signal: init.signal });
    return handler({ url, method: init.method, headers: init.headers, body: init.body ?? null, signal: init.signal, callIndex: calls.length - 1 });
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

/** 构造 fetch 响应（最小 Response 形状）。 */
export function httpResponse(status, body, headers = {}) {
  const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  return {
    status,
    headers: { get: (name) => headers[String(name).toLowerCase()] ?? null },
    text: async () => text,
  };
}
