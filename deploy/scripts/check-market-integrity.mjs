#!/usr/bin/env node
/**
 * P1-21 G1：MKT 历史治理数据完整性检查（只读）。
 *
 * 检出三类「ACTIVE 却不一致」的数据，避免测试夹具被误认为生产授权：
 *   1. ACTIVE grant 指向不存在的 listing（ORPHANED_LISTING）
 *   2. ACTIVE grant 的 approval 不是 APPROVED（TEST_FIXTURE / STALE 审批残留）
 *   3. ACTIVE grant 的 listing 不是 PUBLISHED
 *   4. ACTIVE subscription 指向不存在或非 ACTIVE 的 grant
 *
 * 用法（治理面容器内，只读）：
 *   docker cp deploy/scripts/check-market-integrity.mjs deploy-governance-1:/tmp/
 *   docker exec deploy-governance-1 node /tmp/check-market-integrity.mjs [--json]
 *
 * 退出码：0 = 无问题；1 = 检出问题（用于 CI / 运维巡检）。
 */
import pg from 'pg';

const json = process.argv.includes('--json');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

async function q(sql, params = []) {
  const { rows } = await pool.query(sql, params);
  return rows;
}

const findings = [];

// 1) ACTIVE grant → 不存在 listing
for (const row of await q(
  `SELECT g.grant_id, g.tenant_id, g.listing_id
     FROM market_grant g
     LEFT JOIN market_listing l ON l.id = g.listing_id
    WHERE g.status = 'ACTIVE' AND l.id IS NULL
    ORDER BY g.grant_id`,
)) {
  findings.push({ code: 'ORPHANED_LISTING', grantId: row.grant_id, tenantId: row.tenant_id, listingId: row.listing_id });
}

// 2) ACTIVE grant → approval 非 APPROVED（测试审批失效后的残留）
for (const row of await q(
  `SELECT g.grant_id, g.approval_id, a.status AS approval_status, a.invalid_reason
     FROM market_grant g
     JOIN approvals a ON a.id = g.approval_id
    WHERE g.status = 'ACTIVE' AND a.status <> 'APPROVED'
    ORDER BY g.grant_id`,
)) {
  findings.push({
    code: 'GRANT_APPROVAL_NOT_ACTIVE',
    grantId: row.grant_id,
    approvalId: row.approval_id,
    approvalStatus: row.approval_status,
    invalidReason: row.invalid_reason ?? null,
  });
}

// 3) ACTIVE grant → listing 非 PUBLISHED
for (const row of await q(
  `SELECT g.grant_id, g.listing_id, l.status AS listing_status
     FROM market_grant g
     JOIN market_listing l ON l.id = g.listing_id
    WHERE g.status = 'ACTIVE' AND l.status <> 'PUBLISHED'
    ORDER BY g.grant_id`,
)) {
  findings.push({ code: 'GRANT_LISTING_NOT_PUBLISHED', grantId: row.grant_id, listingId: row.listing_id, listingStatus: row.listing_status });
}

// 4) ACTIVE subscription → grant 缺失/非 ACTIVE
for (const row of await q(
  `SELECT s.subscription_id, s.grant_id, g.status AS grant_status
     FROM market_subscription s
     LEFT JOIN market_grant g ON g.grant_id = s.grant_id
    WHERE s.status = 'ACTIVE' AND (g.grant_id IS NULL OR g.status <> 'ACTIVE')
    ORDER BY s.subscription_id`,
)) {
  findings.push({ code: 'SUBSCRIPTION_GRANT_INVALID', subscriptionId: row.subscription_id, grantId: row.grant_id, grantStatus: row.grant_status ?? null });
}

// 5) PUBLISHED listing → 当前审批不是 APPROVED（测试审批失效后仍挂在目录）
for (const row of await q(
  `SELECT l.id AS listing_id, l.status AS listing_status, a.id AS approval_id, a.status AS approval_status, a.invalid_reason
     FROM market_listing l
     JOIN LATERAL (
       SELECT id, status, invalid_reason FROM approvals
        WHERE subject_ref = l.id AND approval_type = 'market-listing-review'
        ORDER BY created_at DESC LIMIT 1
     ) a ON true
    WHERE l.status = 'PUBLISHED' AND a.status <> 'APPROVED'
    ORDER BY l.id`,
)) {
  findings.push({
    code: 'PUBLISHED_LISTING_APPROVAL_STALE',
    listingId: row.listing_id,
    approvalId: row.approval_id,
    approvalStatus: row.approval_status,
    invalidReason: row.invalid_reason ?? null,
  });
}

if (json) {
  console.log(JSON.stringify({ ok: findings.length === 0, count: findings.length, findings }, null, 2));
} else if (findings.length === 0) {
  console.log('check-market-integrity: OK（无 ORPHANED_LISTING / 失效审批残留 / 非 PUBLISHED / 无效订阅）');
} else {
  console.log(`check-market-integrity: ${findings.length} 项问题`);
  for (const f of findings) console.log(`- ${f.code}: ${JSON.stringify(f)}`);
}

await pool.end();
process.exit(findings.length === 0 ? 0 : 1);
