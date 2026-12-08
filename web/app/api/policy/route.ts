import { authAdmin } from '@/lib/auth';
import { json, readJson, route } from '@/lib/http';
import { normalizePolicy, policyRevision, ValidationError } from '@/lib/policy';
import { currentGlobalPolicy, overrideConflicts, type GlobalPolicyRecord } from '@/lib/service';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

export const GET = route(async ({ req }) => {
  const s = await store();
  await authAdmin(req, s, false);
  return json(await currentGlobalPolicy(s));
});

export const PUT = route(async ({ req }) => {
  const s = await store();
  const admin = await authAdmin(req, s, true);
  const policy = normalizePolicy(await readJson(req));
  const revision = policyRevision(policy);
  // Os overrides dos aparelhos que seguem a política global precisam continuar válidos com a nova.
  const devices = (await s.listDevices()).filter((device) => !device.profileId);
  const conflicts = overrideConflicts(policy, devices);
  if (conflicts.length) throw new ValidationError(['device overrides would become invalid', ...conflicts]);
  const saved: GlobalPolicyRecord = { policy, revision, updatedAt: new Date().toISOString(), updatedBy: admin.username };
  await s.setSetting('global_policy', saved);
  await s.addAudit(admin.username, 'policy.update', 'global', { revision });
  return json(saved);
});
