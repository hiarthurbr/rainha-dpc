import { authAdmin } from '@/lib/auth';
import { json, route } from '@/lib/http';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

export const GET = route(async ({ req }) => {
  const s = await store();
  await authAdmin(req, s, false);
  return json({ entries: await s.listAudit(200) });
});
