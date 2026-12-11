// 回归夹具：直接写入一条 ACTIVE SessionLease。
// 与 task-run-lease-binding.test.mjs 同一口径：只满足 TaskRun 绑定校验，不走生产签发和 Ready 签名。
import { Client } from 'pg';

const digest = (char) => `sha256:${char.repeat(64)}`;

export async function seedActiveSessionLease({ tenantId, sessionId, leaseId }) {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required to seed the isolated SessionLease fixture');
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query(
      `INSERT INTO market_session
         (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
          release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
          resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
          session_manifest_id,manifest_digest,lease_id,revocation_epoch)
       VALUES ($1,$2,'READY','u.smoke','pos.smoke',NULL,$3,$4,'rm.smoke',$5,'{}'::jsonb,'{}'::jsonb,
          $6,$2,$7,'regression fixture',$8,$9,'sm.smoke',$10,$11,1)`,
      [
        sessionId, tenantId, `grant.${sessionId}`, `rel.${sessionId}`, digest('4'),
        `dshres.${sessionId}`, digest('5'), `idem.${sessionId}`, digest('6'), digest('7'), leaseId,
      ],
    );
    await client.query(
      `INSERT INTO market_lease
         (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
          revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
       VALUES ($1,$2,$3,$4,$5,1,$6,'ACTIVE',1,300,now(),now() + interval '10 minutes',now(),
          'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,1)`,
      [leaseId, tenantId, sessionId, digest('7'), `dshres.${sessionId}`, `nonce.${sessionId}`],
    );
  } finally {
    await client.end();
  }
}
