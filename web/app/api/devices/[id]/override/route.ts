import { authAdmin } from '@/lib/auth';
import { HttpError, json, readJson, route } from '@/lib/http';
import { validateOverride } from '@/lib/policy';
import { basePolicyFor, loadPolicyContext, summarizeDevice } from '@/lib/service';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

export const PUT = route<{ id: string }>(async ({ req, params }) => {
  const s = await store();
  const admin = await authAdmin(req, s, true);
  const device = await s.getDevice(params.id);
  if (!device) throw new HttpError(404, 'device not found');
  const ctx = await loadPolicyContext(s);
  const override = validateOverride(basePolicyFor(device, ctx), await readJson(req));
  await s.setDeviceOverride(device.id, override);
  await s.addAudit(admin.username, 'device.override', device.id, override);
  return json(summarizeDevice((await s.getDevice(device.id))!, ctx));
});
