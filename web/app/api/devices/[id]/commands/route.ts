import { authAdmin } from '@/lib/auth';
import { HttpError, json, readJson, route } from '@/lib/http';
import { isPlainObject, ValidationError } from '@/lib/policy';
import { COMMAND_TYPES, PACKAGE_RE, installPayloadFor } from '@/lib/service';
import { store, type Store } from '@/lib/store';

export const dynamic = 'force-dynamic';

async function buildCommandPayload(s: Store, body: any): Promise<Record<string, unknown>> {
  const type = body.type;
  if (!COMMAND_TYPES.has(type)) throw new ValidationError([`unknown command type "${String(type)}"`]);
  const input = isPlainObject(body.payload) ? body.payload : {};
  switch (type) {
    case 'install_app': {
      return installPayloadFor(s, String(input.appId ?? ''));
    }
    case 'uninstall_app': {
      const packageName = String(input.packageName ?? '');
      if (!PACKAGE_RE.test(packageName)) throw new ValidationError(['packageName is not a valid Android package name']);
      return { packageName };
    }
    default:
      return {};
  }
}

export const GET = route<{ id: string }>(async ({ req, params }) => {
  const s = await store();
  await authAdmin(req, s, false);
  const device = await s.getDevice(params.id);
  if (!device) throw new HttpError(404, 'device not found');
  return json({ commands: await s.listCommands(device.id) });
});

export const POST = route<{ id: string }>(async ({ req, params }) => {
  const s = await store();
  const admin = await authAdmin(req, s, true);
  const device = await s.getDevice(params.id);
  if (!device) throw new HttpError(404, 'device not found');
  if (device.retiredAt) throw new HttpError(409, 'device is retired');
  const body = await readJson(req);
  const payload = await buildCommandPayload(s, body);
  const command = await s.createCommand({ deviceId: device.id, type: body.type, payload, createdBy: admin.username });
  await s.addAudit(admin.username, `command.${body.type}`, device.id, payload);
  return json(command, 201);
});
