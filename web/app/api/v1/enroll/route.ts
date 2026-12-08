import { HttpError, cleanText, json, readJson, route } from '@/lib/http';
import { isPlainObject } from '@/lib/policy';
import { randomToken, sha256Hex } from '@/lib/security';
import { loadPolicyContext, signedEnvelopeFor } from '@/lib/service';
import { store } from '@/lib/store';

export const dynamic = 'force-dynamic';

/** O aparelho troca o token de uso único do QR pelo seu token de dispositivo e recebe a política assinada. */
export const POST = route(async ({ req }) => {
  const s = await store();
  const body = await readJson(req);
  const token = typeof body.enrollmentToken === 'string' ? body.enrollmentToken.trim() : '';
  if (token.length < 16 || token.length > 256) throw new HttpError(401, 'invalid enrollment token');
  const enrollment = await s.findEnrollmentByTokenHash(sha256Hex(token));
  if (!enrollment) throw new HttpError(401, 'invalid enrollment token');
  if (enrollment.status !== 'active') throw new HttpError(403, `enrollment token is ${enrollment.status}`);

  const info = isPlainObject(body.device) ? body.device : {};
  const model = cleanText(info.model, 80);
  const manufacturer = cleanText(info.manufacturer, 80);
  const name = cleanText(info.name, 100) || `${manufacturer ?? ''} ${model ?? ''}`.trim() || 'Dispositivo';
  const deviceToken = randomToken(32);
  const profile = enrollment.profileId ? await s.getProfile(enrollment.profileId) : null;

  const device = await s.transaction(async (tx) => {
    const created = await tx.createDevice({
      name,
      tokenHash: sha256Hex(deviceToken),
      model,
      manufacturer,
      androidVersion: cleanText(info.androidVersion, 20),
      sdkInt: Number.isInteger(info.sdkInt) ? info.sdkInt : null,
      profileId: profile?.id ?? null
    });
    if (!(await tx.consumeEnrollment(enrollment.id, created.id))) throw new HttpError(409, 'enrollment token was already used');
    return created;
  });
  await s.addAudit('device', 'device.enroll', device.id, { name, enrollment: enrollment.label, profile: profile?.name ?? null });

  const { revision, envelope, policy } = signedEnvelopeFor(device, await loadPolicyContext(s));
  return json(
    { deviceId: device.id, deviceToken, checkinIntervalMinutes: policy.checkinIntervalMinutes, revision, policy: envelope },
    201
  );
});
