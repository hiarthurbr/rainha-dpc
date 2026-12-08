import { authAdmin } from '@/lib/auth';
import { json, readJson, route } from '@/lib/http';
import { normalizePolicy } from '@/lib/policy';
import { currentGlobalPolicy, profileInput, summarizeProfile } from '@/lib/service';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

export const GET = route(async ({ req }) => {
  const s = await store();
  await authAdmin(req, s, false);
  const counts = new Map<string, number>();
  for (const device of await s.listDevices()) {
    if (device.profileId && !device.retiredAt) counts.set(device.profileId, (counts.get(device.profileId) ?? 0) + 1);
  }
  const profiles = await s.listProfiles();
  return json({ profiles: profiles.map((profile) => summarizeProfile(profile, counts.get(profile.id) ?? 0)) });
});

export const POST = route(async ({ req }) => {
  const s = await store();
  const admin = await authAdmin(req, s, true);
  const body = await readJson(req);
  const { name, description } = await profileInput(body, { findByName: (n) => s.findProfileByName(n) });
  // Um perfil novo começa como cópia da política global, a menos que uma política seja enviada.
  const policy = body.policy === undefined ? (await currentGlobalPolicy(s)).policy : normalizePolicy(body.policy);
  const profile = await s.createProfile({ name, description, policy, updatedBy: admin.username });
  await s.addAudit(admin.username, 'profile.create', profile.id, { name });
  return json(summarizeProfile(profile, 0), 201);
});
