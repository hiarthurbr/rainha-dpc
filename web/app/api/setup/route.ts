import { config } from '@/lib/config';
import { clientIp, HttpError, json, readJson, route } from '@/lib/http';
import { ValidationError } from '@/lib/policy';
import { hashPassword, MIN_ADMIN_PASSWORD_LENGTH, safeEqual } from '@/lib/security';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

/** Diz se o painel ainda precisa do primeiro administrador. Não expõe nada além disso. */
export const GET = route(async () => {
  const s = await store();
  return json({ needsSetup: (await s.adminCount()) === 0, setupEnabled: Boolean(config.setupToken) });
});

/**
 * Cria o primeiro administrador. Exige SETUP_TOKEN (variável de ambiente do projeto) para que ninguém que
 * descubra a URL do painel recém-publicado possa assumir a conta. Depois do primeiro administrador a rota se fecha.
 */
export const POST = route(async ({ req }) => {
  const s = await store();
  const expected = config.setupToken;
  if (!expected) throw new HttpError(503, 'defina SETUP_TOKEN nas variáveis de ambiente para criar o primeiro administrador');
  const body = await readJson(req);
  const key = `setup|${clientIp(req)}`;
  if (await s.loginBlocked(key)) throw new HttpError(429, 'too many failed attempts, try again in 15 minutes');
  const token = typeof body.setupToken === 'string' ? body.setupToken : '';
  if (!safeEqual(token, expected)) {
    await s.recordLoginFailure(key);
    throw new HttpError(401, 'invalid setup token');
  }
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const errors: string[] = [];
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) errors.push('username must have 3 to 40 letters, digits, dots, dashes or underscores');
  if (password.length < MIN_ADMIN_PASSWORD_LENGTH) errors.push(`password must have at least ${MIN_ADMIN_PASSWORD_LENGTH} characters`);
  if (errors.length) throw new ValidationError(errors);
  const hash = await hashPassword(password);
  await s.transaction(async (tx) => {
    await tx.lockSetup();
    if ((await tx.adminCount()) > 0) throw new HttpError(409, 'an administrator already exists');
    await tx.createAdmin(username, hash);
    await tx.addAudit(username, 'admin.create', username, { via: 'setup' });
  });
  return json({ ok: true }, 201);
});
