import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as cryptoSign,
  verify as cryptoVerify
} from 'node:crypto';
import { canonicalJson, POLICY_FORMAT } from './policy.js';

/**
 * Policies are signed with ECDSA P-256 / SHA-256 (DER encoded), which Android has supported since API 1.
 * The DPC embeds the public half and refuses any policy whose signature does not verify.
 */

export function generateSigningKeyPem() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return privateKey.export({ type: 'pkcs8', format: 'pem' });
}

export function loadSigningKey(pem) {
  return createPrivateKey(pem);
}

/** Base64 of the SubjectPublicKeyInfo DER. This is the value the APK build embeds as DPC_POLICY_PUBLIC_KEY. */
export function publicKeyBase64(privateKey) {
  return createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64');
}

export function signText(privateKey, text) {
  return cryptoSign('sha256', Buffer.from(text, 'utf8'), { key: privateKey, dsaEncoding: 'der' }).toString('base64');
}

export function verifyText(publicKeyBase64Der, text, signatureBase64) {
  const key = createPublicKey({
    key: Buffer.from(publicKeyBase64Der, 'base64'),
    format: 'der',
    type: 'spki'
  });
  return cryptoVerify(
    'sha256',
    Buffer.from(text, 'utf8'),
    { key, dsaEncoding: 'der' },
    Buffer.from(signatureBase64, 'base64')
  );
}

/**
 * Builds the envelope sent to devices. `payload` is the exact canonical JSON string that was signed,
 * so the device verifies the bytes it received rather than re-serializing anything.
 */
export function buildSignedPolicy(privateKey, revision, policy) {
  const payload = canonicalJson({ format: POLICY_FORMAT, revision, policy });
  return { payload, signature: signText(privateKey, payload) };
}
