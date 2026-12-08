/**
 * Gera o par de chaves ECDSA P-256 que assina as políticas.
 *   npm run gen-keys
 * Imprime a chave PRIVADA (variável POLICY_SIGNING_KEY da Vercel, secreta) e a chave PÚBLICA
 * (variável DPC_POLICY_PUBLIC_KEY do repositório no GitHub, que o build do APK embute).
 */
import { createPrivateKey } from 'node:crypto';
import { generateSigningKeyPem, publicKeyBase64 } from '@/lib/signing';

const pem = generateSigningKeyPem();
const publicKey = publicKeyBase64(createPrivateKey(pem));

console.log('POLICY_SIGNING_KEY  (SECRETA. Cole na Vercel: Settings > Environment Variables; guarde um backup)\n');
console.log(pem.trim());
console.log('\nOu, em uma linha só, se o campo da Vercel não aceitar várias linhas:\n');
console.log(`POLICY_SIGNING_KEY=${pem.trim().replace(/\n/g, '\\n')}`);
console.log('\nDPC_POLICY_PUBLIC_KEY  (pública. Cadastre como Variable no GitHub: Settings > Secrets and variables > Actions > Variables)\n');
console.log(publicKey);
console.log('\nPerder a chave privada obriga a gerar outro APK com a nova chave pública e a reprovisionar os aparelhos.');
