// 生成发布签名密钥对（Ed25519），输出为 .env.prod 单行形式（\n 转义）
import { generateKeyPairSync } from 'node:crypto';
const pair = generateKeyPairSync('ed25519');
const priv = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const pub = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const esc = (s) => s.replace(/\n/g, '\\n').trim();
console.log('RELEASE_SIGNING_PRIVATE_KEY=' + esc(priv));
console.log('RELEASE_SIGNING_PUBLIC_KEY=' + esc(pub));
