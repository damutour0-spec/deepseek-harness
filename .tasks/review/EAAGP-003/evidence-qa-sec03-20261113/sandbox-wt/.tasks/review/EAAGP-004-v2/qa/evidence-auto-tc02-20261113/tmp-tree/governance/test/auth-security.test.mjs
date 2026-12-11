import assert from 'node:assert/strict';
import test from 'node:test';
import { issueToken, verifyToken } from '../src/auth-tokens.ts';
import { peerCertificateFingerprint, tlsServerOptions } from '../src/tls.ts';
import { assertProductionConfig } from '../src/production-config.ts';

const env = { JWT_SECRET: 'unit-test-secret', AUTH_TOKEN_ISSUER: 'mfg-governance', AUTH_TOKEN_AUDIENCE: 'mfg-console' };
const now = Date.parse('2026-10-30T00:00:00Z');

test('tokens require valid signature, temporal claims, issuer and audience', () => {
  const token = issueToken('alice', { env, now, ttlSeconds: 60 });
  assert.equal(verifyToken(token, { env, now: now + 1000 }).sub, 'alice');
  assert.equal(verifyToken(token, { env, now: now + 61000 }), null);
  assert.equal(verifyToken(`${token}x`, { env, now }), null);
  assert.equal(verifyToken('not-a-token', { env, now }), null);
  assert.equal(verifyToken('e30.bad', { env, now }), null);
  assert.equal(verifyToken(token, { env: { ...env, AUTH_TOKEN_AUDIENCE: 'other' }, now }), null);
});

test('production refuses the development JWT secret', () => {
  assert.throws(() => issueToken('alice', { env: { AUTH_DISABLED: 'false' }, now }), /JWT_SECRET/);
});

test('peer certificate identity comes only from a verified TLS socket', () => {
  const raw = Buffer.from('certificate');
  assert.equal(peerCertificateFingerprint({ authorized: true, getPeerCertificate: () => ({ raw, fingerprint256: 'AA:BB' }) }), 'AA:BB');
  assert.equal(peerCertificateFingerprint({ authorized: false, getPeerCertificate: () => ({ raw, fingerprint256: 'AA:BB' }) }), null);
  assert.equal(peerCertificateFingerprint({}), null);
});

test('TLS server requires a certificate/key pair and a CA when client certificates are enforced', () => {
  assert.equal(tlsServerOptions({}), undefined);
  assert.throws(() => tlsServerOptions({ TLS_CERT_FILE: 'server.crt' }), /configured together/);
  assert.throws(() => tlsServerOptions({ TLS_CERT_FILE: 'server.crt', TLS_KEY_FILE: 'server.key', MTLS_REQUIRE_CLIENT_CERT: 'true' }), /MTLS_CA_FILE/);
});

test('production deployment rejects weak authentication and transport configuration before listen', () => {
  const production = {
    DEPLOYMENT_ENV: 'production', DATABASE_URL: 'postgres://db.example.com/mfg',
    AUTH_DISABLED: 'false', JWT_SECRET: 'production-secret-with-at-least-32-characters',
    TLS_CERT_FILE: 'server.crt', TLS_KEY_FILE: 'server.key',
    MTLS_REQUIRE_CLIENT_CERT: 'true', MTLS_CA_FILE: 'ca.crt', AUTH_COOKIE_SECURE: 'true',
    WECOM_CORP_ID: 'corp', WECOM_CORP_SECRET: 'secret', AUTH_REDIRECT_URI: 'https://console.example.com/auth/callback',
  };
  assert.doesNotThrow(() => assertProductionConfig(production));
  assert.throws(() => assertProductionConfig({ ...production, AUTH_DISABLED: 'true' }), /AUTH_DISABLED/);
  assert.throws(() => assertProductionConfig({ ...production, MTLS_REQUIRE_CLIENT_CERT: 'false' }), /MTLS_REQUIRE_CLIENT_CERT/);
  assert.throws(() => assertProductionConfig({ ...production, AUTH_REDIRECT_URI: 'http://console.example.com/callback' }), /HTTPS/);
  assert.throws(() => assertProductionConfig({ ...production, JWT_SECRET: 'change-me' }), /JWT_SECRET/);
  assert.doesNotThrow(() => assertProductionConfig({ NODE_ENV: 'production', AUTH_DISABLED: 'true' }));
});
