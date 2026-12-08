import { authAdmin, requestOrigin } from '@/lib/auth';
import { json, readJson, route } from '@/lib/http';
import { ValidationError } from '@/lib/policy';
import { currentRelease, PACKAGE_RE, requireHttpsUrl, type Release } from '@/lib/service';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

export const GET = route(async ({ req }) => {
  const s = await store();
  await authAdmin(req, s, false);
  return json(await currentRelease(s, requestOrigin(req)));
});

export const PUT = route(async ({ req }) => {
  const s = await store();
  const admin = await authAdmin(req, s, true);
  const body = await readJson(req);
  const release: Release = {
    packageName: String(body.packageName ?? '').trim(),
    receiver: String(body.receiver ?? '').trim(),
    apkUrl: body.apkUrl ? requireHttpsUrl(body.apkUrl, 'apkUrl') : '',
    signatureChecksum: String(body.signatureChecksum ?? '').trim(),
    serverUrl: body.serverUrl ? requireHttpsUrl(body.serverUrl, 'serverUrl') : ''
  };
  const errors: string[] = [];
  if (!PACKAGE_RE.test(release.packageName)) errors.push('packageName is not a valid Android package name');
  if (!release.receiver.startsWith(release.packageName)) errors.push('receiver must be inside the DPC package');
  if (release.signatureChecksum && !/^[A-Za-z0-9_-]{43}$/.test(release.signatureChecksum)) {
    errors.push('signatureChecksum must be the URL-safe Base64 SHA-256 of the signing certificate');
  }
  if (errors.length) throw new ValidationError(errors);
  await s.setSetting('dpc_release', release);
  await s.addAudit(admin.username, 'dpc-release.update', release.packageName, { apkUrl: release.apkUrl });
  return json(await currentRelease(s, requestOrigin(req)));
});
