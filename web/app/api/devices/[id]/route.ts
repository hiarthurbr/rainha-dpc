import { authAdmin } from '@/lib/auth';
import { HttpError, json, readJson, route } from '@/lib/http';
import { ValidationError } from '@/lib/policy';
import { devicePolicy, loadPolicyContext, summarizeDevice } from '@/lib/service';
import { store, type Store } from '@/lib/store';

export const dynamic = 'force-dynamic';

async function requireDevice(s: Store, id: string) {
  const device = await s.getDevice(id);
  if (!device) throw new HttpError(404, 'device not found');
  return device;
}

export const GET = route<{ id: string }>(async ({ req, params }) => {
  const s = await store();
  await authAdmin(req, s, false);
  const device = await requireDevice(s, params.id);
  const ctx = await loadPolicyContext(s);
  return json({
    ...summarizeDevice(device, ctx),
    override: device.override,
    effectivePolicy: devicePolicy(device, ctx).policy,
    status: device.status,
    installedPackages: device.installedPackages,
    installedVersions: device.installedVersions,
    commands: await s.listCommands(device.id)
  });
});

export const PATCH = route<{ id: string }>(async ({ req, params }) => {
  const s = await store();
  const admin = await authAdmin(req, s, true);
  const device = await requireDevice(s, params.id);
  const body = await readJson(req);
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
  if (!name) throw new ValidationError(['name is required']);
  await s.renameDevice(device.id, name);
  await s.addAudit(admin.username, 'device.rename', device.id, { name });
  const ctx = await loadPolicyContext(s);
  return json(summarizeDevice((await s.getDevice(device.id))!, ctx));
});

export const DELETE = route<{ id: string }>(async ({ req, params }) => {
  const s = await store();
  const admin = await authAdmin(req, s, true);
  const device = await requireDevice(s, params.id);
  await s.retireDevice(device.id);
  await s.addAudit(admin.username, 'device.retire', device.id, { name: device.name });
  return json({ ok: true });
});
