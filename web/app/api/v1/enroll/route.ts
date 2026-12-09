import { HttpError, cleanText, json, readJson, route } from '@/lib/http';
import { isPlainObject } from '@/lib/policy';
import { randomToken, safeEqual, sha256Hex } from '@/lib/security';
import { installPayloadFor, loadPolicyContext, signedEnvelopeFor } from '@/lib/service';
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

  // Prova de que quem repete o enroll é o mesmo aparelho que usou o token (gerada e guardada no aparelho).
  const claim = typeof body.enrollmentClaim === 'string' ? body.enrollmentClaim.trim() : '';
  const claimHash = claim.length >= 16 && claim.length <= 256 ? sha256Hex(claim) : null;

  // Repetição do mesmo aparelho (a resposta anterior se perdeu ou o app caiu antes de guardá-la): devolve o mesmo
  // dispositivo com um token novo, em vez de deixar o aparelho preso com um token "usado".
  if (enrollment.status === 'used' && claimHash && enrollment.deviceId) {
    const stored = await s.enrollmentClaimHash(enrollment.id);
    if (stored && safeEqual(stored, claimHash)) {
      const device = await s.getDevice(enrollment.deviceId);
      if (device && !device.retiredAt) {
        const deviceToken = randomToken(32);
        if (await s.rotateDeviceToken(device.id, sha256Hex(deviceToken))) {
          await s.addAudit('device', 'device.enroll-retry', device.id, { enrollment: enrollment.label });
          const { revision, envelope, policy } = signedEnvelopeFor(device, await loadPolicyContext(s));
          return json({ deviceId: device.id, deviceToken, checkinIntervalMinutes: policy.checkinIntervalMinutes, revision, policy: envelope }, 200);
        }
      }
    }
  }
  if (enrollment.status !== 'active') throw new HttpError(403, `enrollment token is ${enrollment.status}`);

  const info = isPlainObject(body.device) ? body.device : {};
  const model = cleanText(info.model, 80);
  const manufacturer = cleanText(info.manufacturer, 80);
  const name = cleanText(info.name, 100) || `${manufacturer ?? ''} ${model ?? ''}`.trim() || 'Dispositivo';
  const deviceToken = randomToken(32);
  const profile = enrollment.profileId ? await s.getProfile(enrollment.profileId) : null;

  // Tudo na mesma transação, inclusive assinar a política: se algo falhar (chave de assinatura ausente, banco),
  // o token NÃO é consumido e o aparelho pode tentar de novo.
  const result = await s.transaction(async (tx) => {
    const created = await tx.createDevice({
      name,
      tokenHash: sha256Hex(deviceToken),
      model,
      manufacturer,
      androidVersion: cleanText(info.androidVersion, 20),
      sdkInt: Number.isInteger(info.sdkInt) ? info.sdkInt : null,
      profileId: profile?.id ?? null
    });
    if (!(await tx.consumeEnrollment(enrollment.id, created.id, claimHash))) throw new HttpError(409, 'enrollment token was already used');
    // Apps escolhidos no painel: viram comandos pendentes, entregues já no primeiro check-in do aparelho.
    for (const appId of enrollment.installAppIds) {
      let payload: Record<string, unknown>;
      try {
        payload = await installPayloadFor(tx, appId);
      } catch (error) {
        if (error instanceof HttpError && error.status === 404) continue; // o app saiu do catálogo depois do QR
        throw error;
      }
      await tx.createCommand({ deviceId: created.id, type: 'install_app', payload, createdBy: 'enrollment' });
    }
    const signed = signedEnvelopeFor(created, await loadPolicyContext(tx));
    await tx.addAudit('device', 'device.enroll', created.id, { name, enrollment: enrollment.label, profile: profile?.name ?? null });
    return { device: created, ...signed };
  });
  return json(
    { deviceId: result.device.id, deviceToken, checkinIntervalMinutes: result.policy.checkinIntervalMinutes, revision: result.revision, policy: result.envelope },
    201
  );
});
