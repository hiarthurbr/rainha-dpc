import { authAdmin } from '@/lib/auth';
import { HttpError, json, readJson, route } from '@/lib/http';
import { ValidationError } from '@/lib/policy';
import { currentGlobalPolicy, loadPolicyContext, overrideConflicts, summarizeDevice } from '@/lib/service';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

export const PUT = route<{ id: string }>(async ({ req, params }) => {
  const s = await store();
  const admin = await authAdmin(req, s, true);
  const device = await s.getDevice(params.id);
  if (!device) throw new HttpError(404, 'device not found');
  if (device.retiredAt) throw new HttpError(409, 'device is retired');
  const body = await readJson(req);
  const wanted = body.profileId === undefined || body.profileId === null || body.profileId === '' ? null : String(body.profileId);
  const profile = wanted ? await s.getProfile(wanted) : null;
  if (wanted && !profile) throw new HttpError(404, 'profile not found');
  const base = profile ? profile.policy : (await currentGlobalPolicy(s)).policy;
  const conflicts = overrideConflicts(base, [device]);
  if (conflicts.length) throw new ValidationError(['the device override is not valid under this profile', ...conflicts]);
  await s.setDeviceProfile(device.id, profile?.id ?? null);
  await s.addAudit(admin.username, 'device.profile', device.id, { profile: profile?.name ?? null });
  const ctx = await loadPolicyContext(s);
  return json(summarizeDevice((await s.getDevice(device.id))!, ctx));
});
