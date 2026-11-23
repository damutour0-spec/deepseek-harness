// P1-E3-07：资源复证自动续期判定（纯函数）。
// 治理面复证 TTL 默认 12h；过期后 E-01/E-02 全部 fail-closed，因此节点必须在到期前续期。
import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldRenewAttestation } from '../node-agent.mjs';

const HOUR = 3600_000;

test('复证续期：未知到期时间（首次启动/重启）→ 需要续期', () => {
  assert.equal(shouldRenewAttestation({ now: Date.now(), expiresAtMs: null, intervalMs: HOUR }), true);
  assert.equal(shouldRenewAttestation({ now: Date.now(), expiresAtMs: NaN, intervalMs: HOUR }), true);
});

test('复证续期：剩余寿命充足 → 不续期', () => {
  const now = 1_700_000_000_000;
  assert.equal(shouldRenewAttestation({ now, expiresAtMs: now + 10 * HOUR, intervalMs: HOUR }), false);
});

test('复证续期：剩余寿命不足两个检查周期 → 续期', () => {
  const now = 1_700_000_000_000;
  assert.equal(shouldRenewAttestation({ now, expiresAtMs: now + 1.5 * HOUR, intervalMs: HOUR }), true);
  assert.equal(shouldRenewAttestation({ now, expiresAtMs: now - HOUR, intervalMs: HOUR }), true);
});

test('复证续期：参数非法 → 不续期（避免误触发）', () => {
  assert.equal(shouldRenewAttestation({ now: NaN, expiresAtMs: 0, intervalMs: HOUR }), false);
  assert.equal(shouldRenewAttestation({ now: Date.now(), expiresAtMs: 0, intervalMs: 0 }), false);
});

test('复证续期：默认周期小于 TTL 的一半（保证到期前至少触发两次）', async () => {
  const source = await import('node:fs').then((fs) => fs.readFileSync(new URL('../node-agent.mjs', import.meta.url), 'utf8'));
  const match = source.match(/ATTEST_RENEW_MS\s*=\s*Number\(process\.env\.ATTEST_RENEW_MS\s*\?\?\s*([0-9_]+)\)/);
  assert.ok(match, 'ATTEST_RENEW_MS 默认值必须可被静态检查');
  const defaultMs = Number(match[1].replace(/_/g, ''));
  // 服务端默认 TTL 43200s（12h）
  assert.ok(defaultMs > 0 && defaultMs * 2 <= 43_200_000 / 2, `默认续期周期 ${defaultMs}ms 相对 12h TTL 过大`);
});
