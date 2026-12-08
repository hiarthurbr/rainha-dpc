import { authAdmin } from '@/lib/auth';
import { HttpError, json, readJson, route } from '@/lib/http';
import { normalizePolicy, policyRevision, ValidationError } from '@/lib/policy';
import { overrideConflicts, profileInput, summarizeProfile } from '@/lib/service';
import { store, type Store } from '@/lib/store';

export const dynamic = 'force-dynamic';

async function requireProfile(s: Store, id: string) {
  const profile = await s.getProfile(id);
  if (!profile) throw new HttpError(404, 'profile not found');
  return profile;
}

export const GET = route<{ id: string }>(async ({ req, params }) => {
  const s = await store();
  await authAdmin(req, s, false);
  const profile = await requireProfile(s, params.id);
  return json(summarizeProfile(profile, (await s.devicesWithProfile(profile.id)).length));
});

export const PUT = route<{ id: string }>(async ({ req, params }) => {
  const s = await store();
  const admin = await authAdmin(req, s, true);
  const profile = await requireProfile(s, params.id);
  const body = await readJson(req);
  const { name, description } = await profileInput(body, { id: profile.id, findByName: (n) => s.findProfileByName(n) });
  const policy = normalizePolicy(body.policy);
  const devices = await s.devicesWithProfile(profile.id);
  const conflicts = overrideConflicts(policy, devices);
  if (conflicts.length) throw new ValidationError(['device overrides would become invalid', ...conflicts]);
  const saved = await s.updateProfile(profile.id, { name, description, policy, updatedBy: admin.username });
  await s.addAudit(admin.username, 'profile.update', profile.id, { name, revision: policyRevision(policy) });
  return json(summarizeProfile(saved, devices.length));
});

export const DELETE = route<{ id: string }>(async ({ req, params }) => {
  const s = await store();
  const admin = await authAdmin(req, s, true);
  const profile = await requireProfile(s, params.id);
  const devices = await s.devicesWithProfile(profile.id);
  if (devices.length) {
    throw new HttpError(409, 'move the devices to another profile before deleting this one', devices.map((device) => device.name));
  }
  await s.deleteProfile(profile.id);
  await s.addAudit(admin.username, 'profile.delete', profile.id, { name: profile.name });
  return json({ ok: true });
});
