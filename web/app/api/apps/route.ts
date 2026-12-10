import { authAdmin } from '@/lib/auth';
import { config } from '@/lib/config';
import { assertSafeExternalUrl, hashBlob, hashExternal, removeBlob, type HashedFile } from '@/lib/apks';
import { HttpError, json, readJson, route } from '@/lib/http';
import { ValidationError } from '@/lib/policy';
import { ONLINE_WINDOW_MS, PACKAGE_RE } from '@/lib/service';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';
// Conferir o hash de um APK grande leva alguns segundos.
export const maxDuration = 60;

export const GET = route(async ({ req }) => {
  const s = await store();
  await authAdmin(req, s, false);
  const apps = await s.listApps();
  // Para cada pacote do catálogo, quais aparelhos o têm e em que versão; mais a lista de aparelhos para escolher alvos.
  const devices = (await s.listDevices()).filter((device) => !device.retiredAt);
  const packages = new Set(apps.map((app) => app.packageName));
  const installs: Record<string, Array<{ deviceId: string; versionCode: number | null }>> = {};
  for (const packageName of packages) {
    installs[packageName] = devices
      .filter((device) => device.installedPackages.includes(packageName) || packageName in device.installedVersions)
      .map((device) => ({ deviceId: device.id, versionCode: device.installedVersions[packageName] ?? null }));
  }
  return json({
    apps,
    installs,
    devices: devices.map((device) => ({ id: device.id, name: device.name, online: Date.now() - Date.parse(device.lastSeenAt ?? device.enrolledAt) < ONLINE_WINDOW_MS })),
    blobEnabled: config.blobEnabled,
    blobAccess: config.blobAccess,
    maxApkBytes: config.maxApkBytes
  });
});

/**
 * Registra um APK no catálogo. O arquivo não passa por esta função (limite de 4,5 MB da Vercel): ele já está no
 * Vercel Blob (privado, enviado direto do navegador) ou numa URL https externa. O servidor o lê em streaming para
 * calcular o SHA-256 e o tamanho, que o aparelho confere de novo antes de instalar.
 */
export const POST = route(async ({ req }) => {
  const s = await store();
  const admin = await authAdmin(req, s, true);
  const body = await readJson(req);

  const packageName = String(body.packageName ?? '').trim();
  if (!PACKAGE_RE.test(packageName)) throw new ValidationError(['packageName is required and must be a valid Android package name']);
  const label = String(body.label ?? '').trim().slice(0, 100) || packageName;
  const versionName = String(body.versionName ?? '').trim().slice(0, 40) || null;
  const versionCode = /^\d{1,10}$/.test(String(body.versionCode ?? '')) ? Number(body.versionCode) : null;

  if (versionCode !== null && (await s.listApps()).some((app) => app.packageName === packageName && app.versionCode === versionCode)) {
    throw new HttpError(409, `${packageName} já tem a versão (código) ${versionCode} no catálogo; use outro código de versão`);
  }

  const source = body.source;
  let storage: 'blob' | 'external';
  let location: string;
  let hashed: HashedFile;
  if (source === 'blob') {
    if (!config.blobEnabled) throw new HttpError(503, 'Vercel Blob não está configurado (BLOB_READ_WRITE_TOKEN)');
    location = String(body.pathname ?? '');
    storage = 'blob';
    try {
      hashed = await hashBlob(location, config.maxApkBytes);
    } catch (error) {
      console.error('apps: could not register blob', location, error);
      await removeBlob(location);
      throw error;
    }
  } else if (source === 'external') {
    location = assertSafeExternalUrl(String(body.url ?? '')).toString();
    storage = 'external';
    hashed = await hashExternal(location, config.maxApkBytes);
  } else {
    throw new ValidationError(['source must be "blob" or "external"']);
  }

  const app = await s.createApp({ packageName, label, versionName, versionCode, ...hashed, storage, location, createdBy: admin.username });
  await s.addAudit(admin.username, 'app.register', app.id, { packageName, sha256: hashed.sha256, storage });
  return json(app, 201);
});
