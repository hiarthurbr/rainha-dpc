import { authAdmin } from '@/lib/auth';
import { json, route } from '@/lib/http';
import { loadPolicyContext, summarizeDevice } from '@/lib/service';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

export const GET = route(async ({ req }) => {
  const s = await store();
  await authAdmin(req, s, false);
  const ctx = await loadPolicyContext(s);
  const devices = (await s.listDevices()).filter((device) => !device.retiredAt).map((device) => summarizeDevice(device, ctx));
  const online = devices.filter((device) => device.online).length;
  return json({
    devices: devices.length,
    online,
    offline: devices.length - online,
    outOfSync: devices.filter((device) => !device.inSync).length,
    withLocalChanges: devices.filter((device) => device.localChanges).length,
    profiles: ctx.profiles.size,
    pendingEnrollments: (await s.listEnrollments()).filter((enrollment) => enrollment.status === 'active').length,
    recentDevices: [...devices].sort((a, b) => String(b.lastSeenAt ?? '').localeCompare(String(a.lastSeenAt ?? ''))).slice(0, 6),
    recentActivity: await s.listAudit(6)
  });
});
