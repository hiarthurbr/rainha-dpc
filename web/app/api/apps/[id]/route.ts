import { authAdmin } from '@/lib/auth';
import { removeBlob } from '@/lib/apks';
import { HttpError, json, route } from '@/lib/http';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

export const DELETE = route<{ id: string }>(async ({ req, params }) => {
  const s = await store();
  const admin = await authAdmin(req, s, true);
  const app = await s.getApp(params.id);
  if (!app) throw new HttpError(404, 'app not found');
  await s.deleteApp(app.id);
  // O arquivo no Blob só é apagado quando nenhuma outra entrada do catálogo o usa.
  if (app.storage === 'blob' && (await s.countAppsAtLocation('blob', app.location)) === 0) await removeBlob(app.location);
  await s.addAudit(admin.username, 'app.delete', app.id, { packageName: app.packageName });
  return json({ ok: true });
});
