/**
 * GAPA-R2-01：旧 ID → 权威版本对照（legacy asset id/version → authoritative AssetVersion）。
 *
 * 依据：`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.1 `GAPA-R2-01`。
 *
 * 语义（本卡范围）：
 *   - 旧单表 `asset(id, version, kind, ...)` 不再作为新 Release 的权威来源。对照表
 *     `legacy_asset_version_map` 只追加地记录「旧 ID + 旧版本 → 权威 asset/version + 对照时 Digest」。
 *   - 对照状态只有 `MAPPED` / `UNMAPPED`。`UNMAPPED` 行不带权威目标与 Digest，是单独的未映射清单；
 *     Release 引用必须对未映射、目标缺失、Digest 漂移失败关闭，不能把「读过对照表」当成已映射。
 *   - 表只追加：本模块不 UPDATE、不 DELETE 对照行。重新对照（例如权威版本后来才出现）追加
 *     `mapping_revision + 1`，读取只看 `legacy_asset_version_map_current`（每对最新版本）。
 *   - 迁移只加表/索引/视图，不改旧 `asset` 行、不改 `asset_version` 的冻结内容与 `content_digest`。
 *
 * 回滚：停止读取对照表即可；不删除它来伪装从未对照，权威内容不变。
 */
type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export const LEGACY_ASSET_VERSION_MAP_MIGRATION = 'migration-v70-legacy-asset-version-map.sql';
export const LEGACY_ASSET_MAP_STATUSES = Object.freeze(['MAPPED', 'UNMAPPED'] as const);
export type LegacyAssetMapStatus = (typeof LEGACY_ASSET_MAP_STATUSES)[number];
export const LEGACY_ASSET_MAP_DEFAULT_ACTOR = 'system:legacy-asset-map';

export const LEGACY_ASSET_MAP_REASONS = Object.freeze({
  NOT_MAPPED: 'NOT_MAPPED',
  UNMAPPED: 'UNMAPPED',
  AUTHORITATIVE_VERSION_MISSING: 'AUTHORITATIVE_VERSION_MISSING',
  AUTHORITATIVE_VERSION_DIGEST_MISSING: 'AUTHORITATIVE_VERSION_DIGEST_MISSING',
  DIGEST_MISMATCH: 'DIGEST_MISMATCH',
  TARGET_MISMATCH: 'TARGET_MISMATCH',
} as const);

export interface LegacyAssetVersionMapEntry {
  legacyAssetId: string;
  legacyVersion: string;
  legacyKind: string | null;
  authoritativeAssetId: string | null;
  authoritativeVersionId: string | null;
  contentDigest: string | null;
  mappingStatus: LegacyAssetMapStatus;
  mappingRevision: number;
  mappedAt: string | null;
  mappedBy: string | null;
  notes: string | null;
}

export interface LegacyAssetBackfillResult {
  scanned: number;
  inserted: number;
  remapped: number;
  unchanged: number;
  mapped: number;
  unmapped: number;
}

export type LegacyAssetResolution =
  | {
    resolved: true;
    legacyAssetId: string;
    legacyVersion: string;
    authoritativeAssetId: string;
    authoritativeVersionId: string;
    contentDigest: string;
    mappingRevision: number;
  }
  | {
    resolved: false;
    legacyAssetId: string;
    legacyVersion: string;
    reason: (typeof LEGACY_ASSET_MAP_REASONS)[keyof typeof LEGACY_ASSET_MAP_REASONS];
    notes: string | null;
  };

export interface LegacyAssetMapIssue {
  legacyAssetId: string;
  legacyVersion: string;
  mappingRevision: number;
  authoritativeVersionId: string | null;
  reason: (typeof LEGACY_ASSET_MAP_REASONS)[keyof typeof LEGACY_ASSET_MAP_REASONS];
  storedDigest: string | null;
  liveDigest: string | null;
}

export interface LegacyAssetMapVerification {
  valid: boolean;
  checked: number;
  mapped: number;
  unmapped: number;
  issues: LegacyAssetMapIssue[];
}

const pairKey = (assetId: string, version: string): string => `${assetId}\u0000${version}`;

const iso = (value: unknown): string | null =>
  value instanceof Date ? value.toISOString() : typeof value === 'string' && value ? value : null;

function toEntry(row: any): LegacyAssetVersionMapEntry {
  return {
    legacyAssetId: row.legacy_asset_id,
    legacyVersion: row.legacy_version,
    legacyKind: row.legacy_kind ?? null,
    authoritativeAssetId: row.authoritative_asset_id ?? null,
    authoritativeVersionId: row.authoritative_version_id ?? null,
    contentDigest: row.content_digest ?? null,
    mappingStatus: row.mapping_status,
    mappingRevision: Number(row.mapping_revision ?? 1),
    mappedAt: iso(row.mapped_at),
    mappedBy: row.mapped_by ?? null,
    notes: row.notes ?? null,
  };
}

interface DesiredMapping {
  legacyAssetId: string;
  legacyVersion: string;
  legacyKind: string | null;
  mappingStatus: LegacyAssetMapStatus;
  authoritativeAssetId: string | null;
  authoritativeVersionId: string | null;
  contentDigest: string | null;
  notes: string | null;
}

function sameTarget(left: LegacyAssetVersionMapEntry | undefined, right: DesiredMapping): boolean {
  if (!left) return false;
  return left.mappingStatus === right.mappingStatus
    && left.authoritativeAssetId === right.authoritativeAssetId
    && left.authoritativeVersionId === right.authoritativeVersionId
    && left.contentDigest === right.contentDigest;
}

/**
 * 一次性读取旧 `asset`，按 `(id, version)` 找到权威 `asset_version`，只追加对照行。
 *
 * - 已存在且目标/Digest 未变的对保持不变（不产生新 revision，不 UPDATE）。
 * - 目标或状态变化的对追加下一 revision（append-only，保留历史 revision）。
 * - 权威版本不存在、或权威行 `content_digest` 缺失的对记为 `UNMAPPED`，不冒充已对照。
 * - 不修改旧 `asset`，不修改 `asset_version`。可重复执行（幂等、可续跑）。
 */
export async function backfillLegacyAssetVersionMap(
  db: Db,
  options: { mappedBy?: string } = {},
): Promise<LegacyAssetBackfillResult> {
  const mappedBy = options.mappedBy?.trim() || LEGACY_ASSET_MAP_DEFAULT_ACTOR;
  const candidates = (await db.query(
    `SELECT a.id AS legacy_asset_id,
            a.version AS legacy_version,
            a.kind AS legacy_kind,
            av.asset_id AS authoritative_asset_id,
            av.id AS authoritative_version_id,
            av.content_digest AS content_digest
       FROM asset a
       LEFT JOIN asset_version av ON av.asset_id = a.id AND av.version = a.version
      ORDER BY a.id, a.version`,
  )).rows;

  const latest = new Map<string, LegacyAssetVersionMapEntry>();
  for (const row of (await db.query('SELECT * FROM legacy_asset_version_map_current')).rows) {
    latest.set(pairKey(row.legacy_asset_id, row.legacy_version), toEntry(row));
  }

  const result: LegacyAssetBackfillResult = {
    scanned: candidates.length, inserted: 0, remapped: 0, unchanged: 0, mapped: 0, unmapped: 0,
  };

  for (const candidate of candidates) {
    const desired = desiredMappingOf(candidate);
    if (desired.mappingStatus === 'MAPPED') result.mapped += 1;
    else result.unmapped += 1;

    const key = pairKey(desired.legacyAssetId, desired.legacyVersion);
    const existing = latest.get(key);
    if (sameTarget(existing, desired)) {
      result.unchanged += 1;
      continue;
    }

    const revision = (existing?.mappingRevision ?? 0) + 1;
    await db.query(
      `INSERT INTO legacy_asset_version_map
         (legacy_asset_id, legacy_version, legacy_kind, authoritative_asset_id,
          authoritative_version_id, content_digest, mapping_status, mapping_revision, mapped_by, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (legacy_asset_id, legacy_version, mapping_revision) DO NOTHING`,
      [
        desired.legacyAssetId, desired.legacyVersion, desired.legacyKind,
        desired.authoritativeAssetId, desired.authoritativeVersionId, desired.contentDigest,
        desired.mappingStatus, revision, mappedBy, desired.notes,
      ],
    );
    result.inserted += 1;
    if (revision > 1) result.remapped += 1;
    latest.set(key, {
      legacyAssetId: desired.legacyAssetId,
      legacyVersion: desired.legacyVersion,
      legacyKind: desired.legacyKind,
      authoritativeAssetId: desired.authoritativeAssetId,
      authoritativeVersionId: desired.authoritativeVersionId,
      contentDigest: desired.contentDigest,
      mappingStatus: desired.mappingStatus,
      mappingRevision: revision,
      mappedAt: null,
      mappedBy,
      notes: desired.notes,
    });
  }

  return result;
}

function desiredMappingOf(candidate: any): DesiredMapping {
  const legacyAssetId = String(candidate.legacy_asset_id);
  const legacyVersion = String(candidate.legacy_version);
  const base = {
    legacyAssetId,
    legacyVersion,
    legacyKind: candidate.legacy_kind ?? null,
  } as const;

  if (!candidate.authoritative_version_id) {
    return {
      ...base,
      mappingStatus: 'UNMAPPED',
      authoritativeAssetId: null,
      authoritativeVersionId: null,
      contentDigest: null,
      notes: LEGACY_ASSET_MAP_REASONS.AUTHORITATIVE_VERSION_MISSING,
    };
  }

  const digest = typeof candidate.content_digest === 'string' ? candidate.content_digest.trim() : '';
  if (!digest) {
    return {
      ...base,
      mappingStatus: 'UNMAPPED',
      authoritativeAssetId: null,
      authoritativeVersionId: null,
      contentDigest: null,
      notes: LEGACY_ASSET_MAP_REASONS.AUTHORITATIVE_VERSION_DIGEST_MISSING,
    };
  }

  return {
    ...base,
    mappingStatus: 'MAPPED',
    authoritativeAssetId: candidate.authoritative_asset_id,
    authoritativeVersionId: candidate.authoritative_version_id,
    contentDigest: digest,
    notes: null,
  };
}

/** 读取一对旧 ID/版本的最新对照行（无则 null）。 */
export async function getLegacyAssetVersionMapEntry(
  db: Db,
  legacyAssetId: string,
  legacyVersion: string,
): Promise<LegacyAssetVersionMapEntry | null> {
  const row = (await db.query(
    `SELECT * FROM legacy_asset_version_map_current
      WHERE legacy_asset_id = $1 AND legacy_version = $2`,
    [legacyAssetId, legacyVersion],
  )).rows[0];
  return row ? toEntry(row) : null;
}

/**
 * 未映射清单：以当前旧 `asset` 行为准，列出最新对照不是 `MAPPED`（或从未对照）的旧 ID/版本。
 * 单独返回，避免把未映射行混进已对照样本。
 */
export async function listUnmappedLegacyAssets(db: Db): Promise<LegacyAssetVersionMapEntry[]> {
  const rows = (await db.query(
    `SELECT a.id AS legacy_asset_id,
            a.version AS legacy_version,
            a.kind AS legacy_kind,
            m.authoritative_asset_id,
            m.authoritative_version_id,
            m.content_digest,
            COALESCE(m.mapping_status, 'UNMAPPED') AS mapping_status,
            COALESCE(m.mapping_revision, 0) AS mapping_revision,
            m.mapped_at,
            m.mapped_by,
            m.notes
       FROM asset a
       LEFT JOIN legacy_asset_version_map_current m
         ON m.legacy_asset_id = a.id AND m.legacy_version = a.version
      WHERE m.legacy_asset_id IS NULL OR m.mapping_status <> 'MAPPED'
      ORDER BY a.id, a.version`,
  )).rows;
  return rows.map(toEntry);
}

/**
 * 从旧 ID/版本解析权威版本。未映射、权威行缺失、目标身份不符或 Digest 漂移都失败关闭。
 * 解析只做读，不写对照表；Release 引用侧必须使用这个入口而不是直接读 `asset`。
 */
export async function resolveLegacyAssetVersion(
  db: Db,
  legacyAssetId: string,
  legacyVersion: string,
): Promise<LegacyAssetResolution> {
  const entry = await getLegacyAssetVersionMapEntry(db, legacyAssetId, legacyVersion);
  if (!entry) {
    return {
      resolved: false, legacyAssetId, legacyVersion,
      reason: LEGACY_ASSET_MAP_REASONS.NOT_MAPPED, notes: null,
    };
  }
  if (entry.mappingStatus !== 'MAPPED') {
    return {
      resolved: false, legacyAssetId, legacyVersion,
      reason: LEGACY_ASSET_MAP_REASONS.UNMAPPED, notes: entry.notes,
    };
  }
  const authoritativeAssetId = entry.authoritativeAssetId;
  const authoritativeVersionId = entry.authoritativeVersionId;
  const expectedDigest = entry.contentDigest;
  if (authoritativeAssetId === null || authoritativeVersionId === null || expectedDigest === null) {
    // MAPPED 行被 target CHECK 保证三列非空；走到这里说明表被绕过，仍然失败关闭。
    return {
      resolved: false, legacyAssetId, legacyVersion,
      reason: LEGACY_ASSET_MAP_REASONS.TARGET_MISMATCH, notes: entry.notes,
    };
  }

  const authoritative = (await db.query(
    'SELECT id, asset_id, version, content_digest FROM asset_version WHERE id = $1',
    [authoritativeVersionId],
  )).rows[0];
  if (!authoritative) {
    return {
      resolved: false, legacyAssetId, legacyVersion,
      reason: LEGACY_ASSET_MAP_REASONS.AUTHORITATIVE_VERSION_MISSING, notes: entry.notes,
    };
  }
  if (authoritative.asset_id !== authoritativeAssetId || authoritative.version !== legacyVersion) {
    return {
      resolved: false, legacyAssetId, legacyVersion,
      reason: LEGACY_ASSET_MAP_REASONS.TARGET_MISMATCH, notes: entry.notes,
    };
  }
  const liveDigest = typeof authoritative.content_digest === 'string' ? authoritative.content_digest : null;
  if (liveDigest !== expectedDigest) {
    return {
      resolved: false, legacyAssetId, legacyVersion,
      reason: LEGACY_ASSET_MAP_REASONS.DIGEST_MISMATCH, notes: entry.notes,
    };
  }

  return {
    resolved: true,
    legacyAssetId,
    legacyVersion,
    authoritativeAssetId,
    authoritativeVersionId,
    contentDigest: expectedDigest,
    mappingRevision: entry.mappingRevision,
  };
}

/**
 * 对账：最新 revision 的 `MAPPED` 行必须仍指向同一权威行，且 `content_digest` 与对照时一致。
 * 返回问题清单；`valid=false` 表示对照表不能作为 Release 依据。
 */
export async function verifyLegacyAssetVersionMap(db: Db): Promise<LegacyAssetMapVerification> {
  const latest = (await db.query('SELECT * FROM legacy_asset_version_map_current ORDER BY legacy_asset_id, legacy_version')).rows
    .map(toEntry);
  const issues: LegacyAssetMapIssue[] = [];
  let mapped = 0;
  let unmapped = 0;

  for (const entry of latest) {
    if (entry.mappingStatus !== 'MAPPED') {
      unmapped += 1;
      continue;
    }
    mapped += 1;
    const live = (await db.query(
      'SELECT id, asset_id, version, content_digest FROM asset_version WHERE id = $1',
      [entry.authoritativeVersionId],
    )).rows[0];
    if (!live) {
      issues.push({
        legacyAssetId: entry.legacyAssetId,
        legacyVersion: entry.legacyVersion,
        mappingRevision: entry.mappingRevision,
        authoritativeVersionId: entry.authoritativeVersionId,
        reason: LEGACY_ASSET_MAP_REASONS.AUTHORITATIVE_VERSION_MISSING,
        storedDigest: entry.contentDigest,
        liveDigest: null,
      });
      continue;
    }
    if (live.asset_id !== entry.authoritativeAssetId || live.version !== entry.legacyVersion) {
      issues.push({
        legacyAssetId: entry.legacyAssetId,
        legacyVersion: entry.legacyVersion,
        mappingRevision: entry.mappingRevision,
        authoritativeVersionId: entry.authoritativeVersionId,
        reason: LEGACY_ASSET_MAP_REASONS.TARGET_MISMATCH,
        storedDigest: entry.contentDigest,
        liveDigest: live.content_digest ?? null,
      });
      continue;
    }
    const liveDigest = typeof live.content_digest === 'string' ? live.content_digest : null;
    if (liveDigest !== entry.contentDigest) {
      issues.push({
        legacyAssetId: entry.legacyAssetId,
        legacyVersion: entry.legacyVersion,
        mappingRevision: entry.mappingRevision,
        authoritativeVersionId: entry.authoritativeVersionId,
        reason: LEGACY_ASSET_MAP_REASONS.DIGEST_MISMATCH,
        storedDigest: entry.contentDigest,
        liveDigest,
      });
    }
  }

  return { valid: issues.length === 0, checked: latest.length, mapped, unmapped, issues };
}
