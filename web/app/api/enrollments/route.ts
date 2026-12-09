import { authAdmin, requestOrigin } from '@/lib/auth';
import { json, HttpError, readJson, route } from '@/lib/http';
import { ValidationError } from '@/lib/policy';
import { randomToken, sha256Hex } from '@/lib/security';
import { assertReleaseComplete, currentRelease, provisioningFor } from '@/lib/service';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

export const GET = route(async ({ req }) => {
  const s = await store();
  await authAdmin(req, s, false);
  const profiles = new Map((await s.listProfiles()).map((profile) => [profile.id, profile.name]));
  const enrollments = (await s.listEnrollments()).map((enrollment) => ({
    ...enrollment,
    profileName: enrollment.profileId ? profiles.get(enrollment.profileId) ?? null : null
  }));
  return json({ enrollments });
});

export const POST = route(async ({ req }) => {
  const s = await store();
  const admin = await authAdmin(req, s, true);
  const body = await readJson(req);
  const label = typeof body.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 100) : 'Novo dispositivo';
  const hours = body.expiresInHours === undefined ? 24 : Number(body.expiresInHours);
  if (!Number.isInteger(hours) || hours < 1 || hours > 168) throw new ValidationError(['expiresInHours must be between 1 and 168']);
  let profile = null;
  if (body.profileId !== undefined && body.profileId !== null && body.profileId !== '') {
    profile = await s.getProfile(String(body.profileId));
    if (!profile) throw new HttpError(404, 'profile not found');
  }
  let installAppIds: string[] = [];
  if (body.installAppIds !== undefined && body.installAppIds !== null) {
    if (!Array.isArray(body.installAppIds) || body.installAppIds.length > 30) throw new ValidationError(['installAppIds must be a list with at most 30 apps']);
    installAppIds = [...new Set<string>(body.installAppIds.map((id: unknown) => String(id)))];
    for (const appId of installAppIds) {
      if (!(await s.getApp(appId))) throw new HttpError(404, 'app not found in the catalog');
    }
  }
  const release = await currentRelease(s, requestOrigin(req));
  assertReleaseComplete(release);
  const token = randomToken(24);
  const enrollment = await s.createEnrollment({
    label,
    tokenHash: sha256Hex(token),
    expiresAt: new Date(Date.now() + hours * 3600e3).toISOString(),
    createdBy: admin.username,
    profileId: profile?.id ?? null,
    installAppIds
  });
  await s.addAudit(admin.username, 'enrollment.create', enrollment.id, { label, profile: profile?.name ?? null, installApps: installAppIds.length });
  const qr = await provisioningFor(release, token);
  // O token só aparece aqui; o servidor guarda apenas o hash.
  return json({ enrollment: { ...enrollment, profileName: profile?.name ?? null }, token, provisioning: qr.payload, qrDataUrl: qr.qrDataUrl }, 201);
});
