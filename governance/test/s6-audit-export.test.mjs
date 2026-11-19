// EAAGP-003 S6：审计事件链 / Checkpoint / ExportJob。
// 覆盖：
//   1) 追加写：sequence／prevEventHash／eventHash 链式绑定，任意字段篡改都能被 verify 发现；
//   2) 订正只追加正确事件（correctsEventId），引用更早事件；未知引用拒绝；
//   3) Checkpoint：Merkle root、区间、Ed25519 独立审计键；缺外部锚点 → PENDING（对外 PENDING_ANCHOR），
//      锚定后才是 VERIFIED；篡改事件或错公钥校验失败；
//   4) ExportJob：申请／生成／下载／投递每阶段重新 PDP；含 raw 双权限；Egress 目的地；撤权后 READY 也拒绝；
//      过期拒绝；明确 receipt 才 DELIVERED；每次动作有审计记录。
// 纯逻辑测试，不连真实 PostgreSQL。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUDIT_GENESIS_HASH, AUDIT_PENDING_ANCHOR, AuditChain, AuditError, auditCheckpointView, merkleRootOf,
  verifyAuditCheckpoint, verifyAuditEvents,
} from '../src/audit-chain.ts';
import {
  ExportJobError, ExportJobService, exportJobView,
} from '../src/export-job.ts';
import { generateLeaseKeyPair } from '../src/offline-lease.ts';

const AUDIT_KEYS = generateLeaseKeyPair();
const OTHER_KEYS = generateLeaseKeyPair();
const MANIFEST = 'sha256:' + 'a'.repeat(64);
const NOW = new Date('2026-11-19T00:00:00.000Z');

const eventInput = (overrides = {}) => ({
  tenantId: 't1',
  actorType: 'human',
  actorId: 'alice',
  action: 'sec.audit.read',
  resourceType: 'audit',
  resourceId: 'run_ledger',
  outcome: 'PERMIT',
  safeReasonCode: 'EXPLICIT_ALLOW',
  classification: 'internal',
  ...overrides,
});

function chainWith(count = 3) {
  const chain = new AuditChain({ now: () => NOW });
  for (let index = 1; index <= count; index += 1) {
    chain.append(eventInput({ action: index === 1 ? 'sec.audit.read' : 'sec.approval.decide', safeReasonCode: `REASON_${index}` }));
  }
  return chain;
}

// ============================== AuditEvent 链 ==============================

test('追加写：sequence 连续、prevEventHash 衔接创世哈希、eventHash 为 sha256', () => {
  const chain = chainWith(3);
  const events = chain.list();
  assert.equal(events.length, 3);
  assert.equal(events[0].sequence, 1);
  assert.equal(events[0].prevEventHash, AUDIT_GENESIS_HASH);
  assert.equal(events[1].prevEventHash, events[0].eventHash);
  assert.equal(events[2].prevEventHash, events[1].eventHash);
  for (const event of events) assert.match(event.eventHash, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(chain.verify(), { valid: true, brokenAt: null, reason: null });
  assert.equal(chain.head.sequence, 3);
});

test('追加写：变更任意字段（actor／outcome／classification）都能被 verify 发现', () => {
  const events = [...chainWith(3).list()];
  for (const [field, value] of [['actorId', 'mallory'], ['outcome', 'DENY'], ['classification', 'restricted'], ['resourceId', 'other']]) {
    const tampered = events.map((event) => ({ ...event }));
    tampered[1][field] = value;
    const result = verifyAuditEvents(tampered);
    assert.equal(result.valid, false, `篡改 ${field} 必须被发现`);
    assert.equal(result.brokenAt, 2);
    assert.match(result.reason, /eventHash does not match/);
  }
  // 删除中间事件（缺口）同样被发现。
  const gap = [events[0], events[2]];
  const gapResult = verifyAuditEvents(gap);
  assert.equal(gapResult.valid, false);
  assert.match(gapResult.reason, /expected sequence 2/);
});

test('链隔离与订正：chainId 不一致拒绝；correctsEventId 只指向同链更早事件', () => {
  const chain = chainWith(2);
  const first = chain.list()[0];
  assert.throws(() => chain.append(eventInput({ chainId: 'other-chain' })), (error) => error instanceof AuditError && error.code === 'AUDIT_CHAIN_MISMATCH');
  assert.throws(() => chain.append(eventInput({ correctsEventId: 'audit_missing' })), (error) => error.code === 'AUDIT_CORRECTION_UNKNOWN');

  const corrected = chain.append(eventInput({
    actorType: 'node', actorId: 'node-1', outcome: 'FAILED', safeReasonCode: 'CORRECTION',
    correctsEventId: first.eventId, classification: 'confidential',
  }));
  assert.equal(corrected.correctsEventId, first.eventId);
  assert.equal(corrected.sequence, 3);
  assert.equal(chain.list()[0].outcome, 'PERMIT', '订正不得修改原事件');
  assert.equal(chain.verify().valid, true);
});

test('追加写：未知 actorType／outcome／classification 拒绝', () => {
  const chain = new AuditChain();
  assert.throws(() => chain.append(eventInput({ actorType: 'robot' })), (error) => error.code === 'AUDIT_EVENT_INVALID');
  assert.throws(() => chain.append(eventInput({ outcome: 'MAYBE' })), (error) => error.code === 'AUDIT_EVENT_INVALID');
  assert.throws(() => chain.append(eventInput({ classification: 'top-secret' })), (error) => error.code === 'AUDIT_EVENT_INVALID');
  assert.throws(() => chain.append(eventInput({ tenantId: '' })), (error) => error.code === 'AUDIT_EVENT_INVALID');
});

// ============================== Checkpoint ==============================

test('Checkpoint：Merkle root 正确；缺外部锚点只能 PENDING，对外投影 PENDING_ANCHOR', () => {
  const chain = chainWith(3);
  const checkpoint = chain.createCheckpoint({ keyId: AUDIT_KEYS.keyId, privateKeyPem: AUDIT_KEYS.privateKeyPem, now: NOW });
  assert.equal(checkpoint.verificationState, 'PENDING');
  assert.ok(checkpoint.signature.startsWith('ed25519:'));
  assert.equal(checkpoint.merkleRoot, merkleRootOf(chain.list().map((event) => event.eventHash)));
  assert.equal(auditCheckpointView(checkpoint).verificationState, AUDIT_PENDING_ANCHOR, '缺锚点不得显示 VERIFIED');

  const verification = verifyAuditCheckpoint(checkpoint, chain.list(), { publicKeyPem: AUDIT_KEYS.publicKeyPem });
  assert.deepEqual(verification, { valid: true, reason: null });
  assert.deepEqual(verifyAuditCheckpoint(checkpoint, chain.list(), { publicKeyPem: OTHER_KEYS.publicKeyPem }).valid, false, '错公钥校验失败');
  assert.equal(verifyAuditCheckpoint(checkpoint, chain.list()).valid, false, '有签名但未给公钥必须失败');

  const anchored = chain.anchorCheckpoint(checkpoint, { externalAnchorRef: 'worm://bucket/2026/11/19/1', externalAnchoredAt: NOW.toISOString() });
  assert.equal(anchored.verificationState, 'VERIFIED');
  assert.equal(auditCheckpointView(anchored).verificationState, 'VERIFIED');
  assert.throws(() => chain.anchorCheckpoint(checkpoint, { externalAnchorRef: '', externalAnchoredAt: '' }), (error) => error.code === 'AUDIT_CHECKPOINT_INVALID');
});

test('Checkpoint：区间校验、空链拒绝、篡改事件后 Merkle root 校验失败', () => {
  const chain = chainWith(3);
  assert.throws(() => new AuditChain().createCheckpoint({ keyId: AUDIT_KEYS.keyId }), (error) => error.code === 'AUDIT_CHECKPOINT_INVALID');
  assert.throws(() => chain.createCheckpoint({ keyId: AUDIT_KEYS.keyId, fromSequence: 2, toSequence: 9 }), (error) => error.code === 'AUDIT_CHECKPOINT_INVALID');

  const checkpoint = chain.createCheckpoint({ keyId: AUDIT_KEYS.keyId, privateKeyPem: AUDIT_KEYS.privateKeyPem, now: NOW });
  const fieldTampered = chain.list().map((event) => ({ ...event }));
  fieldTampered[0].outcome = 'DENY';
  assert.equal(verifyAuditEvents(fieldTampered).valid, false, '字段篡改由链校验发现');
  const hashTampered = chain.list().map((event) => ({ ...event }));
  hashTampered[0].eventHash = 'sha256:' + 'f'.repeat(64);
  const result = verifyAuditCheckpoint(checkpoint, hashTampered, { publicKeyPem: AUDIT_KEYS.publicKeyPem });
  assert.equal(result.valid, false, '事件 hash 被替换后 Merkle root 必须不匹配');
  assert.match(result.reason, /merkle root/);
});

// ============================== ExportJob ==============================

const EXPORT_ACTOR = { subjectId: 'auditor-1', tenantId: 't1', kind: 'human', permissions: ['sec.audit.export'], roles: ['auditor'] };
const RAW_ACTOR = { ...EXPORT_ACTOR, permissions: ['sec.audit.export', 'sec.auditraw.read'] };
const EGRESS = ['s3://approved-bucket', 'https://soc.example.com/ingest'];

function exportService(options = {}) {
  const audits = [];
  const service = new ExportJobService({
    authorize: options.authorize ?? (() => ({ allow: true, reasonCode: 'EXPLICIT_ALLOW', decisionId: 'dec' })),
    egressAllowlist: EGRESS,
    audit: (record) => audits.push(record),
    now: options.now ?? (() => NOW),
  });
  return { service, audits };
}

test('ExportJob：申请需要 sec.audit.export；含 raw 需要双权限；目的地必须在 Egress allowlist', async () => {
  const { service, audits } = exportService();
  await assert.rejects(
    () => service.request({ actor: { ...EXPORT_ACTOR, permissions: [] }, filterCanonical: {}, destination: EGRESS[0] }),
    (error) => error instanceof ExportJobError && error.code === 'EXPORT_AUTHORIZATION_DENIED',
  );
  assert.equal(service.list().length, 0, '拒绝的申请不得创建 job');

  await assert.rejects(
    () => service.request({ actor: EXPORT_ACTOR, includesRaw: true, filterCanonical: {}, destination: EGRESS[0] }),
    (error) => error.code === 'EXPORT_RAW_PERMISSION_REQUIRED',
  );
  await assert.rejects(
    () => service.request({ actor: EXPORT_ACTOR, filterCanonical: {}, destination: 'https://evil.example.com' }),
    (error) => error.code === 'EXPORT_EGRESS_DENIED',
  );

  const ok = await service.request({ actor: EXPORT_ACTOR, filterCanonical: { from: '2026-11-01', to: '2026-11-19' }, destination: EGRESS[0] });
  assert.equal(ok.status, 'AUTHORIZED');
  assert.equal(ok.filterHash.startsWith('sha256:'), true);
  assert.ok(audits.some((record) => record.stage === 'REQUEST' && record.outcome === 'ACCEPTED'));
  assert.ok(audits.some((record) => record.outcome === 'DENY' && record.safeReasonCode === 'RAW_PERMISSION_REQUIRED'));

  const raw = await service.request({ actor: RAW_ACTOR, includesRaw: true, filterCanonical: {}, destination: EGRESS[1] });
  assert.equal(raw.includesRaw, true);
  assert.equal(raw.classification, 'confidential');
});

test('ExportJob 生命周期：申请→生成→READY→下载→投递，每阶段重新授权且留审计', async () => {
  const stages = [];
  const { service, audits } = exportService({ authorize: ({ stage }) => { stages.push(stage); return { allow: true, reasonCode: 'ALLOW' }; } });
  const job = await service.request({ actor: EXPORT_ACTOR, filterCanonical: {}, destination: EGRESS[0] });
  assert.equal(job.status, 'AUTHORIZED');
  assert.equal((await service.startGeneration(job.exportJobId, EXPORT_ACTOR)).status, 'GENERATING');
  const ready = await service.completeGeneration(job.exportJobId, { actor: EXPORT_ACTOR, rowCount: 12, manifestDigest: MANIFEST });
  assert.equal(ready.status, 'READY');
  assert.equal(ready.rowCount, 12);
  assert.equal(ready.manifestDigest, MANIFEST);

  const { downloadGrantHash } = await service.download(job.exportJobId, EXPORT_ACTOR);
  assert.ok(downloadGrantHash.startsWith('grant_'));
  const delivered = await service.deliver(job.exportJobId, { actor: EXPORT_ACTOR, destination: EGRESS[0], deliveryReceiptDigest: 'sha256:' + 'b'.repeat(64) });
  assert.equal(delivered.status, 'DELIVERED');
  assert.equal(delivered.deliveryReceiptDigest, 'sha256:' + 'b'.repeat(64));
  assert.deepEqual(stages, ['REQUEST', 'GENERATE', 'DOWNLOAD', 'DELIVER'], '每个阶段都必须重新 PDP');
  const outcomes = audits.filter((record) => record.outcome === 'SUCCEEDED').map((record) => record.stage);
  assert.deepEqual(outcomes, ['GENERATE', 'DOWNLOAD', 'DELIVER']);
  assert.equal(exportJobView(delivered).filterCanonical, undefined, '视图不暴露原始 filter 内容');
});

test('ExportJob：READY 之后撤权 → REVOKED，下载被拒；delivered 不可撤', async () => {
  let allowDownload = true;
  const { service } = exportService({ authorize: ({ stage }) => ({ allow: stage !== 'DOWNLOAD' || allowDownload, reasonCode: 'POLICY' }) });
  const job = await service.request({ actor: EXPORT_ACTOR, filterCanonical: {}, destination: EGRESS[0] });
  await service.startGeneration(job.exportJobId, EXPORT_ACTOR);
  await service.completeGeneration(job.exportJobId, { actor: EXPORT_ACTOR, rowCount: 1, manifestDigest: MANIFEST });

  allowDownload = false;
  await assert.rejects(
    () => service.download(job.exportJobId, EXPORT_ACTOR),
    (error) => error.code === 'EXPORT_REVOKED' && error.status === 403,
  );
  assert.equal(service.get(job.exportJobId).status, 'REVOKED');
  await assert.rejects(() => service.download(job.exportJobId, EXPORT_ACTOR), (error) => error.code === 'EXPORT_REVOKED');

  // 显式撤权：READY 之后立即失效；DELIVERED 之后转入补偿流程。
  const second = await service.request({ actor: EXPORT_ACTOR, filterCanonical: {}, destination: EGRESS[0] });
  await service.startGeneration(second.exportJobId, EXPORT_ACTOR);
  await service.completeGeneration(second.exportJobId, { actor: EXPORT_ACTOR, rowCount: 1, manifestDigest: MANIFEST });
  assert.equal(service.revoke(second.exportJobId, 'ACCESS_REVOKED', EXPORT_ACTOR).status, 'REVOKED');
  await assert.rejects(() => service.download(second.exportJobId, EXPORT_ACTOR), (error) => error.code === 'EXPORT_REVOKED');

  allowDownload = true;
  const third = await service.request({ actor: EXPORT_ACTOR, filterCanonical: {}, destination: EGRESS[0] });
  await service.startGeneration(third.exportJobId, EXPORT_ACTOR);
  await service.completeGeneration(third.exportJobId, { actor: EXPORT_ACTOR, rowCount: 1, manifestDigest: MANIFEST });
  await service.download(third.exportJobId, EXPORT_ACTOR);
  await service.deliver(third.exportJobId, { actor: EXPORT_ACTOR, destination: EGRESS[0], deliveryReceiptDigest: 'sha256:' + 'c'.repeat(64) });
  assert.throws(() => service.revoke(third.exportJobId, 'TOO_LATE', EXPORT_ACTOR), (error) => error.code === 'EXPORT_STAGE_NOT_ALLOWED');
});

test('ExportJob：阶段顺序、receipt、目的地一致性、跨租户与过期', async () => {
  const { service } = exportService();
  const job = await service.request({ actor: EXPORT_ACTOR, filterCanonical: {}, destination: EGRESS[0] });
  await assert.rejects(() => service.download(job.exportJobId, EXPORT_ACTOR), (error) => error.code === 'EXPORT_STAGE_NOT_ALLOWED');
  await service.startGeneration(job.exportJobId, EXPORT_ACTOR);
  await service.completeGeneration(job.exportJobId, { actor: EXPORT_ACTOR, rowCount: 2, manifestDigest: MANIFEST });

  await assert.rejects(
    () => service.deliver(job.exportJobId, { actor: EXPORT_ACTOR, destination: EGRESS[0], deliveryReceiptDigest: '' }),
    (error) => error.code === 'EXPORT_RECEIPT_REQUIRED',
  );
  await assert.rejects(
    () => service.deliver(job.exportJobId, { actor: EXPORT_ACTOR, destination: EGRESS[1], deliveryReceiptDigest: 'sha256:' + 'b'.repeat(64) }),
    (error) => error.code === 'EXPORT_EGRESS_DENIED',
  );
  await assert.rejects(
    () => service.download(job.exportJobId, { ...EXPORT_ACTOR, tenantId: 't2' }),
    (error) => error.status === 404 && error.code === 'EXPORT_JOB_NOT_FOUND',
  );

  const laterClock = exportService({ now: () => new Date(NOW.getTime() + 8 * 24 * 60 * 60 * 1000) });
  const laterJob = await laterClock.service.request({ actor: EXPORT_ACTOR, filterCanonical: { late: true }, destination: EGRESS[0] });
  assert.equal(laterJob.status, 'AUTHORIZED');

  // 同一实例 + 可注入时钟：提交时 TTL 1s，超过后下载被拒并置 EXPIRED。
  let clock = NOW.getTime();
  const clockService = new ExportJobService({ authorize: () => ({ allow: true }), egressAllowlist: EGRESS, now: () => new Date(clock) });
  const job2 = await clockService.request({ actor: EXPORT_ACTOR, filterCanonical: {}, destination: EGRESS[0], expiresInMs: 1_000 });
  await clockService.startGeneration(job2.exportJobId, EXPORT_ACTOR);
  await clockService.completeGeneration(job2.exportJobId, { actor: EXPORT_ACTOR, rowCount: 1, manifestDigest: MANIFEST });
  clock += 2_000;
  await assert.rejects(() => clockService.download(job2.exportJobId, EXPORT_ACTOR), (error) => error.code === 'EXPORT_EXPIRED' && error.status === 410);
  assert.equal(clockService.get(job2.exportJobId).status, 'EXPIRED');
});

test('ExportJob：expireStale 收口过期 job；空 allowlist 时所有目的地 EGRESS_DENIED', async () => {
  let clock = NOW.getTime();
  const service = new ExportJobService({ authorize: () => ({ allow: true }), egressAllowlist: EGRESS, now: () => new Date(clock) });
  const job = await service.request({ actor: EXPORT_ACTOR, filterCanonical: {}, destination: EGRESS[0], expiresInMs: 1_000 });
  clock += 2_000;
  const expired = service.expireStale();
  assert.equal(expired.length, 1);
  assert.equal(expired[0].exportJobId, job.exportJobId);
  assert.equal(expired[0].status, 'EXPIRED');

  const strict = new ExportJobService({ authorize: () => ({ allow: true }), egressAllowlist: [] });
  await assert.rejects(
    () => strict.request({ actor: EXPORT_ACTOR, filterCanonical: {}, destination: EGRESS[0] }),
    (error) => error.code === 'EXPORT_EGRESS_DENIED',
  );
});

test('ExportJob：生成阶段被拒 → DENIED，不能继续下载', async () => {
  const { service } = exportService({ authorize: ({ stage }) => ({ allow: stage !== 'GENERATE', reasonCode: 'GENERATE_DENIED' }) });
  const job = await service.request({ actor: EXPORT_ACTOR, filterCanonical: {}, destination: EGRESS[0] });
  await assert.rejects(() => service.startGeneration(job.exportJobId, EXPORT_ACTOR), (error) => error.code === 'EXPORT_AUTHORIZATION_DENIED');
  assert.equal(service.get(job.exportJobId).status, 'DENIED');
  await assert.rejects(() => service.download(job.exportJobId, EXPORT_ACTOR), (error) => error.code === 'EXPORT_STAGE_NOT_ALLOWED');
});

test('ExportJob：无 authorizer 构造直接失败（不存在隐式放行）', () => {
  assert.throws(() => new ExportJobService({ authorize: undefined, egressAllowlist: EGRESS }), (error) => error.code === 'EXPORT_AUTHORIZATION_DENIED');
  const strict = new ExportJobService({ authorize: () => ({ allow: true }), egressAllowlist: [] });
  assert.throws(() => strict.get('missing'), (error) => error.code === 'EXPORT_JOB_NOT_FOUND');
});
