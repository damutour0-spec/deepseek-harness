// 用治理自己的 signPackageRelease 给 rel.e3.001 签名，写回 package_release，
// 并打印节点侧需要的 RELEASE_TRUSTED_PUBLIC_KEYS（keyId 与 governance keyIdForPublicKey 一致）。
import pg from 'pg';
import { signPackageRelease } from '/app/dist/release-signing.js';

const REL = 'rel.e3.001';
const client = new pg.Client();
await client.connect();
try {
  const { rows } = await client.query(
    'SELECT id, artifact_id, content_digest, status FROM package_release WHERE id=$1', [REL],
  );
  const rel = rows[0];
  if (!rel) throw new Error(`package_release not found: ${REL}`);

  const signed = signPackageRelease({
    id: rel.id,
    artifact_id: rel.artifact_id,
    content_digest: rel.content_digest,
  });

  await client.query(
    `UPDATE package_release
        SET signature=$2, signature_algorithm=$3, signature_key_id=$4, signed_at=now()
      WHERE id=$1`,
    [REL, signed.signature, signed.algorithm, signed.keyId],
  );

  console.log('SIGNED_RELEASE=' + REL);
  console.log('SIGNING_KEY_ID=' + signed.keyId);
  console.log('RELEASE_TRUSTED_PUBLIC_KEYS=' + JSON.stringify(JSON.stringify([
    { keyId: signed.keyId, publicKey: signed.publicKey },
  ])));
} catch (error) {
  console.error('SIGN_RELEASE_FAILED:', error?.message ?? JSON.stringify(error));
  process.exitCode = 1;
} finally {
  await client.end();
}
