#!/bin/bash
# E3-2 前置：生成 ReleaseManifest 签名密钥 + seed Grant/Manifest/岗位，并写 RELEASE_TRUSTED_PUBLIC_KEYS
set -eu
ENVF=/opt/eaagp/deploy/.env.prod

docker exec -e PGHOST=postgres -e PGUSER=mfg -e PGDATABASE=mfg_governance -e PGPASSWORD="$(grep '^POSTGRES_PASSWORD=' "$ENVF" | cut -d= -f2-)" \
  deploy-governance-1 node -e '
const { generateKeyPairSync, sign, createHash } = require("crypto");
const { Client } = require("pg");
const D = (s) => "sha256:" + createHash("sha256").update(String(s)).digest("hex");
const TENANT = "tenant-a", GRANT = "grant.e3.001", POS = "pos.e3.quality", REL = "rel.e3.001";
const client = new Client();
(async () => {
  await client.connect();
  const keys = generateKeyPairSync("ed25519");
  const priv = keys.privateKey; const pubPem = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
  const keyId = "rel.e3." + Date.now().toString(36);

  await client.query("BEGIN");
  const now = new Date();
  const releaseContentDigest = D("release-content-e3");
  const entries = [
    { type: "ROLE", id: "role.quality-analysis", version: "1.2", digest: D("role.quality-analysis") },
    { type: "SKILL", id: "skill.quality.anomaly-analysis", version: "1.4.0", digest: D("skill.quality.anomaly-analysis") },
  ];
  const manifest = {
    schemaVersion: "eaagp.release-manifest/v1", tenantId: TENANT, releaseManifestId: "rm.e3.001",
    releaseId: REL, roleId: "role.quality-analysis", rolePackageId: "rpkg.001",
    releaseContentDigest, entries, runtimeRequirements: { runtimeType: "dsh", runtimeVersion: "0.2.2-rc.1" },
    createdAt: now.toISOString(),
  };
  const contentDigest = D(JSON.stringify(manifest));
  const sig = sign(null, Buffer.from(contentDigest), priv).toString("base64");
  await client.query(`INSERT INTO role_definition (id,name,tenant_id) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING`, ["role.quality-analysis", "质量异常分析", TENANT]);
  await client.query(`INSERT INTO role_package (id,role_id,version_label,runtime_requirements,content_digest) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`, ["rpkg.001", "role.quality-analysis", "1.2", JSON.stringify(manifest.runtimeRequirements), D("rpkg")]);
  await client.query(`INSERT INTO build_artifact (id,role_package_id,runtime_type,runtime_version,compiler_version,content_digest) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING`, ["art.001", "rpkg.001", "dsh", "0.2.2-rc.1", "dsh-compiler-0.3.0", D("art")]);
  await client.query(`INSERT INTO package_release (id,artifact_id,content_digest,status) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING`, [REL, "art.001", D("art"), "APPROVED"]);
  await client.query(
    `INSERT INTO release_manifest
       (id,schema_version,tenant_id,release_id,role_id,role_package_id,role_package_digest,release_content_digest,
        artifact_id,compiler_version,runtime_requirements,entries,evaluation_run_id,evaluation_digest,content_digest,
        manifest,signature,signing_key_id,status,created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'art.001','dsh-compiler-0.3.0',$9,$10,'evr.e3',$11,$12,$13,$14,$15,'ACTIVE','svc.e3')
     ON CONFLICT (id) DO UPDATE SET status='ACTIVE', signature=EXCLUDED.signature, signing_key_id=EXCLUDED.signing_key_id,
       content_digest=EXCLUDED.content_digest, manifest=EXCLUDED.manifest, entries=EXCLUDED.entries`,
    ["rm.e3.001", "eaagp.release-manifest/v1", TENANT, REL, "role.quality-analysis", "rpkg.001", D("rpkg"),
     releaseContentDigest, JSON.stringify(manifest.runtimeRequirements), JSON.stringify(entries), D("evr"),
     contentDigest, JSON.stringify(manifest), sig, keyId],
  );
  await client.query(
    `INSERT INTO market_org_position_projection (position_id,tenant_id,status,display_name,position_version,position_digest,source)
     VALUES ($1,$2,'ACTIVE','质量部分析岗','v1',$3,'SEC') ON CONFLICT (position_id) DO UPDATE SET status='ACTIVE'`,
    [POS, TENANT, D("pos")],
  );
  const caps = { skills: [{ skillId: "skill.quality.anomaly-analysis", version: "1.4.0", contentDigest: D("skill.quality.anomaly-analysis") }], tools: [], contexts: [], dataScopes: ["QMS-READ"] };
  await client.query(
    `INSERT INTO market_grant
       (grant_id,tenant_id,status,subject_type,subject_json,subject_digest,listing_id,listing_status_at_grant,
        revision_no,revision_digest,role_package_id,package_digest,release_id,release_content_digest,
        allowed_capabilities,capability_digest,environment_constraints,expires_at,revocation_epoch,
        approval_id,approval_payload_hash,requested_by,purpose,idempotency_key,create_request_digest,revision)
     VALUES ($1,$2,'ACTIVE','ORG_POSITION',$3,$4,'lst_e3_001','PUBLISHED','lrev_001',$5,'rpkg.001',$6,$7,$8,$9,$10,$11,NULL,1,'apv.e3',$12,'e3-pilot','E3 试点 Grant','grant-e3-1',$13,1)
     ON CONFLICT (grant_id) DO UPDATE SET status='ACTIVE', expires_at=NULL`,
    [GRANT, TENANT, JSON.stringify({ type: "ORG_POSITION", orgPositionIds: [POS] }), D("subj"),
     D("lrev"), D("rpkg"), REL, D("art"), JSON.stringify(caps), D("caps"),
     JSON.stringify({ fleetTags: ["plant"], allowedExecutionModes: ["GATEWAY", "CONNECTOR"], resources: [] }), D("env"), D("req")],
  );
  await client.query("COMMIT");
  console.log("RELEASE_TRUSTED_PUBLIC_KEYS=" + JSON.stringify(JSON.stringify([{ keyId, publicKey: pubPem }])));
  await client.end();
})().catch(async (e) => { console.error(e.message); try { await client.query("ROLLBACK"); } catch {} process.exit(1); });
' 2>&1 | tee /tmp/rel-trust.env
