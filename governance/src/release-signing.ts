// PackageRelease Ed25519 签名：绑定 Release、Artifact 与不可变内容摘要。
// 私钥只存在于治理面；节点通过带外配置的公钥强制验签。
import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { canonicalJson } from './compiler.js';

export interface ReleaseSigningRecord {
  id: string;
  artifact_id?: string;
  artifactId?: string;
  content_digest?: string;
  contentDigest?: string;
}

export interface TrustedReleaseKey {
  keyId: string;
  publicKey: string;
  algorithm?: 'ed25519';
}

export function releaseSigningPayload(release: ReleaseSigningRecord): string {
  const releaseId = release.id;
  const artifactId = release.artifact_id ?? release.artifactId;
  const contentDigest = release.content_digest ?? release.contentDigest;
  if (!releaseId || !artifactId || !contentDigest) throw new Error('release id/artifactId/contentDigest are required for signing');
  return canonicalJson({ schemaVersion: 1, releaseId, artifactId, contentDigest });
}

export function keyIdForPublicKey(publicKey: string): string {
  return 'key.' + createHash('sha256').update(publicKey.trim()).digest('hex').slice(0, 16);
}

/** 缺配发布签名私钥时的治理错误码（HTTP 503，避免被包装成 500 INTERNAL）。不进入 §6.2 的 17 个目标码。 */
export const RELEASE_SIGNING_KEY_REQUIRED = 'RELEASE_SIGNING_KEY_REQUIRED';

function signingKeyRequiredError(message: string): Error & { status: number; statusCode: number; code: string } {
  const error = new Error(message) as Error & { status: number; statusCode: number; code: string };
  error.status = 503;
  error.statusCode = 503;
  error.code = RELEASE_SIGNING_KEY_REQUIRED;
  return error;
}

function readKey(value: string | undefined, file: string | undefined, fileEnvName: string): string | null {
  if (file) {
    try {
      return readFileSync(file, 'utf8').trim();
    } catch {
      throw signingKeyRequiredError(`${fileEnvName} could not be read`);
    }
  }
  return value ? value.replace(/\\n/g, '\n').trim() : null;
}

let developmentKeys: { privateKey: string; publicKey: string } | null = null;

export function loadReleaseSigningConfig(env: NodeJS.ProcessEnv = process.env): {
  privateKey: string;
  publicKey: string;
  keyId: string;
} {
  let privateKey = readKey(env.RELEASE_SIGNING_PRIVATE_KEY, env.RELEASE_SIGNING_PRIVATE_KEY_FILE, 'RELEASE_SIGNING_PRIVATE_KEY_FILE');
  let publicKey = readKey(env.RELEASE_SIGNING_PUBLIC_KEY, env.RELEASE_SIGNING_PUBLIC_KEY_FILE, 'RELEASE_SIGNING_PUBLIC_KEY_FILE');
  if (!privateKey && env.AUTH_DISABLED === 'true') {
    // 仅隔离开发环境提供便利；正式环境必须显式配置持久私钥。
    if (!developmentKeys) {
      const pair = generateKeyPairSync('ed25519');
      developmentKeys = {
        privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
        publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      };
    }
    privateKey = developmentKeys.privateKey;
    publicKey = developmentKeys.publicKey;
  }
  if (!privateKey) throw signingKeyRequiredError('RELEASE_SIGNING_PRIVATE_KEY or RELEASE_SIGNING_PRIVATE_KEY_FILE is required');
  if (!publicKey) publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
  return { privateKey, publicKey, keyId: keyIdForPublicKey(publicKey) };
}

export function signPackageRelease(release: ReleaseSigningRecord, env: NodeJS.ProcessEnv = process.env): {
  signature: string;
  algorithm: 'ed25519';
  keyId: string;
  publicKey: string;
} {
  const config = loadReleaseSigningConfig(env);
  const payload = Buffer.from(releaseSigningPayload(release));
  const signature = sign(null, payload, config.privateKey).toString('base64url');
  return {
    signature: `ed25519:${config.keyId}:${signature}`,
    algorithm: 'ed25519',
    keyId: config.keyId,
    publicKey: config.publicKey,
  };
}

export function verifyPackageRelease(
  release: ReleaseSigningRecord & { signature?: string | null },
  trustedKeys: TrustedReleaseKey[],
  required = true,
): boolean {
  if (!release.signature) {
    if (required) throw new Error('release signature is required');
    return false;
  }
  const [algorithm, keyId, encoded, extra] = release.signature.split(':');
  if (algorithm !== 'ed25519' || !keyId || !encoded || extra) throw new Error('unsupported release signature format');
  const trusted = trustedKeys.find((key) => key.keyId === keyId);
  if (!trusted) throw new Error(`release signing key is not trusted: ${keyId}`);
  const valid = verify(null, Buffer.from(releaseSigningPayload(release)), trusted.publicKey, Buffer.from(encoded, 'base64url'));
  if (!valid) throw new Error('release signature verification failed');
  return true;
}
