/**
 * Cria (ou redefine a senha de) um administrador direto no banco, sem passar pela tela de primeiro acesso.
 *   DATABASE_URL=postgres://... ADMIN_PASSWORD='uma senha longa' npm run create-admin -- nome-do-usuario
 * A senha vem de ADMIN_PASSWORD ou do stdin (nunca como argumento, para não ficar no histórico do shell).
 */
import { closeDb } from '@/lib/db';
import { hashPassword, MIN_ADMIN_PASSWORD_LENGTH } from '@/lib/security';
import { store } from '@/lib/store';

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return '';
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
}

async function main() {
  const username = (process.argv[2] ?? '').trim();
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) {
    throw new Error('Informe o usuário (3 a 40 letras, números, ponto, hífen ou sublinhado): npm run create-admin -- nome');
  }
  const password = process.env.ADMIN_PASSWORD || (await readStdin());
  if (password.length < MIN_ADMIN_PASSWORD_LENGTH) {
    throw new Error(`Defina ADMIN_PASSWORD (ou envie pelo stdin) com pelo menos ${MIN_ADMIN_PASSWORD_LENGTH} caracteres.`);
  }
  const s = await store();
  const hash = await hashPassword(password);
  const existing = await s.findAdmin(username);
  if (existing) {
    await s.setAdminPassword(username, hash);
    await s.addAudit('cli', 'admin.password-reset', username);
    console.log(`Senha de "${username}" redefinida.`);
  } else {
    await s.createAdmin(username, hash);
    await s.addAudit('cli', 'admin.create', username, { via: 'cli' });
    console.log(`Administrador "${username}" criado.`);
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
