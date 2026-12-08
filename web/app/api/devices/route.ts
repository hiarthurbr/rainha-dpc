import { authAdmin } from '@/lib/auth';
import { json, route } from '@/lib/http';
import { loadPolicyContext, summarizeDevice } from '@/lib/service';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

export const GET = route(async ({ req }) => {
  const s = await store();
  await authAdmin(req, s, false);
  const ctx = await loadPolicyContext(s);
  return json({ devices: (await s.listDevices()).map((device) => summarizeDevice(device, ctx)) });
});
