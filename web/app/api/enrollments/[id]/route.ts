import { authAdmin } from '@/lib/auth';
import { json, route } from '@/lib/http';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

export const DELETE = route<{ id: string }>(async ({ req, params }) => {
  const s = await store();
  const admin = await authAdmin(req, s, true);
  await s.revokeEnrollment(params.id);
  await s.addAudit(admin.username, 'enrollment.revoke', params.id);
  return json({ ok: true });
});
