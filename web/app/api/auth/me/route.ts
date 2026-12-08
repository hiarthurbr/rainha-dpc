import { authAdmin } from '@/lib/auth';
import { json, route } from '@/lib/http';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

export const GET = route(async ({ req }) => {
  const admin = await authAdmin(req, await store(), false);
  return json({ username: admin.username, csrfToken: admin.csrfToken });
});
