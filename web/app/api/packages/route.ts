import { authAdmin } from '@/lib/auth';
import { json, route } from '@/lib/http';
import { DEFAULT_ALLOWED_PACKAGES } from '@/lib/policy';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

/** Sugestões de pacotes para o editor de política: padrões, catálogo de APKs e o que os aparelhos já reportaram. */
export const GET = route(async ({ req }) => {
  const s = await store();
  await authAdmin(req, s, false);
  const seen = new Map<string, number>();
  for (const device of await s.listDevices()) {
    if (device.retiredAt) continue;
    for (const packageName of device.installedPackages) seen.set(packageName, (seen.get(packageName) ?? 0) + 1);
  }
  return json({
    defaults: DEFAULT_ALLOWED_PACKAGES,
    catalog: (await s.listApps()).map((app) => ({ packageName: app.packageName, label: app.label })),
    seen: [...seen].map(([packageName, devices]) => ({ packageName, devices })).sort((a, b) => a.packageName.localeCompare(b.packageName))
  });
});
