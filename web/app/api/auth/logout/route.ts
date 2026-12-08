import { authAdmin, sessionCookie } from '@/lib/auth';
import { json, route } from '@/lib/http';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

export const POST = route(async ({ req }) => {
  const s = await store();
  const admin = await authAdmin(req, s, true);
  await s.deleteSession(admin.tokenHash);
  await s.addAudit(admin.username, 'logout');
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(req, '', 0) });
});
