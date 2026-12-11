/**
 * EAAGP-001 S7 兼容结论聚合：把 S4 的 versioned validation 结论带入影响分析。
 * 不生成新结论、不默认兼容；没有验证证据一律 UNKNOWN。
 */
export interface AggregatedCompatibility {
  compatibility: 'COMPATIBLE' | 'INCOMPATIBLE' | 'UNKNOWN';
  validationId: string | null;
  validatorVersion: string | null;
  reason: string;
}

export async function aggregateCompatibility(
  db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
  versionIds: string[],
): Promise<Map<string, AggregatedCompatibility>> {
  const result = new Map<string, AggregatedCompatibility>();
  for (const versionId of versionIds) {
    const rows = (await db.query(
      `SELECT id, result, validator_version, subject_version_id, candidate_version_id, created_at
         FROM schema_validations
        WHERE (subject_version_id=$1 OR candidate_version_id=$1) AND status IN ('COMPLETED','PARTIAL')
        ORDER BY created_at DESC LIMIT 1`,
      [versionId],
    )).rows;
    const row = rows[0];
    if (!row) {
      result.set(versionId, { compatibility: 'UNKNOWN', validationId: null, validatorVersion: null, reason: 'no validation available' });
      continue;
    }
    const compatibility = row.result === 'compatible' ? 'COMPATIBLE' : row.result === 'incompatible' ? 'INCOMPATIBLE' : 'UNKNOWN';
    result.set(versionId, {
      compatibility,
      validationId: row.id,
      validatorVersion: row.validator_version,
      reason: compatibility === 'UNKNOWN' ? 'validation did not produce a directional conclusion' : `validation ${row.id}`,
    });
  }
  return result;
}
