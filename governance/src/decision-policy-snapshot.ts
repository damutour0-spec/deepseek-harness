/**
 * GAPC-P0-05：Action Registry / PolicySnapshot 只读快照（B 线）。
 *
 * 依据：AC-M3 契约 §3.1 注记 ①（`policy_snapshot` 的 Policy ID/版本/digest 与 Action Registry 以
 * TD-02 设计/契约定稿为准）与 B 线 2026-12-23 六项接口第 4 项。
 *
 * 语义边界：
 *   - **复用 TD-02 既有形状**：`bPolicySnapshot` 与 `actionRegistry` 的字段名、来源、计数与
 *     `governance/src/task-definition.ts` 的 `buildPolicySnapshot` 完全一致（由
 *     `gapc-p0-05-grant-authority.test.mjs` 与 TD-02 输出做 deepEqual 对齐）；
 *   - 只读；不改 Policy/Decision/Action Registry，不重造 B 权威；`snapshotRole` 明确
 *     `READ_ONLY_POLICY_SNAPSHOT_NOT_A_DECISION`，每次受保护调用仍需新的 Decision；
 *   - TD-02 的 `policySnapshot` 还包含 C 侧 `role_package.policies`（`policies`/`policyDigest`/
 *     `rolePackageId`/`roleId`），那部分属于 ROLE/RUN 装配上下文，不在本 B 只读引用内；
 *   - `grantPolicies` 追加 B 线 Grant 授权门策略目录（P0-07 消费方按 Decision 引用 Policy ID）。
 */
import { digestContent } from './compiler.js';
import { ACTION_REGISTRY_DATA } from './action-registry.data.js';
import {
  ACTION_ALIAS_VERSION,
  ACTION_REGISTRY_ID,
  ACTION_REGISTRY_SCHEMA_VERSION,
  ACTION_REGISTRY_STATUS,
} from './action-registry.js';
import { BUILTIN_POLICY_ROWS, loadPolicySnapshot } from './pdp.js';
import {
  GRANT_DENY_POLICY_CATALOG,
  GRANT_POLICY_CATALOG_SCHEMA_VERSION,
  type GrantDenyPolicyDescriptor,
} from './grant-authority.js';

export const DECISION_POLICY_SNAPSHOT_SCHEMA_VERSION = 'eaagp.decision-policy-snapshot/v1';
export const DECISION_POLICY_SNAPSHOT_ROLE = 'READ_ONLY_POLICY_SNAPSHOT_NOT_A_DECISION' as const;

export type DecisionPolicySnapshotDb = {
  query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }>;
};

export interface DecisionPolicySnapshot {
  schemaVersion: typeof DECISION_POLICY_SNAPSHOT_SCHEMA_VERSION;
  snapshotRole: typeof DECISION_POLICY_SNAPSHOT_ROLE;
  /** 与 TD-02 `policy_snapshot.bPolicySnapshot` 同形。 */
  bPolicySnapshot: {
    source: 'pdp.loadPolicySnapshot';
    policyVersion: string;
    policyDigest: string;
    policyIds: string[];
    builtinPolicyCount: number;
    databasePolicyCount: number;
  };
  /** 与 TD-02 `policy_snapshot.actionRegistry` 同形。 */
  actionRegistry: {
    source: 'action-registry';
    registryId: string;
    schemaVersion: string;
    status: string;
    aliasVersion: string;
    digest: string;
    actions: string[];
  };
  /** B 线 Grant 授权门策略目录（不属于 role policy 行，不改变 bPolicySnapshot.policyIds 计数）。 */
  grantPolicies: {
    schemaVersion: typeof GRANT_POLICY_CATALOG_SCHEMA_VERSION;
    source: 'grant-authority';
    policies: readonly GrantDenyPolicyDescriptor[];
  };
}

/**
 * 读取当前生效的 B 只读策略快照（`policy` 表 + 内置基线 + Action Registry 快照）。
 * 任一策略行变化都会改变 `policyDigest`/`policyVersion`（与 PDP 缓存键同源）；读取失败向上抛出。
 */
export async function loadDecisionPolicySnapshot(db: DecisionPolicySnapshotDb): Promise<DecisionPolicySnapshot> {
  const pdpPolicy = await loadPolicySnapshot(db);
  const builtinPolicyIds = BUILTIN_POLICY_ROWS.map((row) => `builtin:${row.subject}:${row.action}:${row.resource}`);
  const databasePolicyIds = pdpPolicy.rows.map((row: any) => `policy:${String(row.id)}`);
  const actionRegistryActions = ACTION_REGISTRY_DATA.actions.map((entry) => entry.action).sort();
  return {
    schemaVersion: DECISION_POLICY_SNAPSHOT_SCHEMA_VERSION,
    snapshotRole: DECISION_POLICY_SNAPSHOT_ROLE,
    bPolicySnapshot: {
      source: 'pdp.loadPolicySnapshot',
      policyVersion: pdpPolicy.version,
      policyDigest: pdpPolicy.digest,
      policyIds: [...builtinPolicyIds, ...databasePolicyIds],
      builtinPolicyCount: BUILTIN_POLICY_ROWS.length,
      databasePolicyCount: pdpPolicy.rows.length,
    },
    actionRegistry: {
      source: 'action-registry',
      registryId: ACTION_REGISTRY_ID,
      schemaVersion: ACTION_REGISTRY_SCHEMA_VERSION,
      status: ACTION_REGISTRY_STATUS,
      aliasVersion: ACTION_ALIAS_VERSION,
      digest: digestContent(ACTION_REGISTRY_DATA),
      actions: actionRegistryActions,
    },
    grantPolicies: {
      schemaVersion: GRANT_POLICY_CATALOG_SCHEMA_VERSION,
      source: 'grant-authority',
      policies: GRANT_DENY_POLICY_CATALOG,
    },
  };
}
