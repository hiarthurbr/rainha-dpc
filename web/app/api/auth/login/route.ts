import { sessionCookie, sessionLifetimeSeconds } from '@/lib/auth';
import { config } from '@/lib/config';
import { clientIp, HttpError, json, readJson, route } from '@/lib/http';
import { DUMMY_HASH, randomToken, sha256Hex, verifyPassword } from '@/lib/security';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

export const POST = route(async ({ req }) => {
  const s = await store();
  const body = await readJson(req);
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const key = `${username.toLowerCase()}|${clientIp(req)}`;
  if (await s.loginBlocked(key)) throw new HttpError(429, 'too many failed sign-in attempts, try again in 15 minutes');
  const admin = username ? await s.findAdmin(username) : null;
  const valid = await verifyPassword(password, admin ? admin.password_hash : DUMMY_HASH);
  if (!admin || !valid) {
    await s.recordLoginFailure(key);
    await s.addAudit(username || '(unknown)', 'login.failed');
    throw new HttpError(401, 'invalid username or password');
  }
  await s.clearLoginFailures(key);
  const token = randomToken(32);
  const csrf = randomToken(24);
  await s.purgeExpiredSessions();
  await s.createSession(sha256Hex(token), admin.id, csrf, new Date(Date.now() + config.sessionHours * 3600e3).toISOString());
  await s.addAudit(admin.username, 'login');
  return json({ username: admin.username, csrfToken: csrf }, 200, {
    'Set-Cookie': sessionCookie(req, token, sessionLifetimeSeconds())
  });
});

