import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as cryptoSign,
  verify as cryptoVerify,
  type KeyObject
} from 'node:crypto';
import { canonicalJson, POLICY_FORMAT, type Policy } from '@/lib/policy';
import { config } from '@/lib/config';

/**
 * As políticas são assinadas com ECDSA P-256 / SHA-256 (assinatura DER), suportado pelo Android desde a API 1.
 * O DPC embute a chave pública e recusa qualquer política cuja assinatura não confira.
 */

export function generateSigningKeyPem(): string {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
}

export function loadSigningKey(pem: string): KeyObject {
  return createPrivateKey(pem);
}

/** Base64 do SubjectPublicKeyInfo DER. É o valor que o build do APK embute como DPC_POLICY_PUBLIC_KEY. */
export function publicKeyBase64(privateKey: KeyObject): string {
  return createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64');
}

export function signText(privateKey: KeyObject, text: string): string {
  return cryptoSign('sha256', Buffer.from(text, 'utf8'), { key: privateKey, dsaEncoding: 'der' }).toString('base64');
}

export function verifyText(publicKeyBase64Der: string, text: string, signatureBase64: string): boolean {
  const key = createPublicKey({ key: Buffer.from(publicKeyBase64Der, 'base64'), format: 'der', type: 'spki' });
  return cryptoVerify('sha256', Buffer.from(text, 'utf8'), { key, dsaEncoding: 'der' }, Buffer.from(signatureBase64, 'base64'));
}

/**
 * Monta o envelope enviado aos aparelhos. `payload` é exatamente a string JSON canônica que foi assinada,
 * então o aparelho confere os bytes recebidos em vez de serializar de novo.
 */
export function buildSignedPolicy(privateKey: KeyObject, revision: string, policy: Policy) {
  const payload = canonicalJson({ format: POLICY_FORMAT, revision, policy });
  return { payload, signature: signText(privateKey, payload) };
}

/** Chave configurada no ambiente. Sem ela nenhum aparelho conseguiria verificar políticas, então falhamos alto. */
export function configuredSigningKey(): KeyObject {
  const pem = config.signingKeyPem;
  if (!pem) throw new Error('POLICY_SIGNING_KEY não está configurada. Gere uma com "npm run gen-keys".');
  return loadSigningKey(pem);
}
